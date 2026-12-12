import {
  type AttemptKind,
  type AttemptRequest,
  type CheckResponse,
  DAILY_GOALS,
  type FeaturesResponse,
  type MeResponse,
  type Profile,
  REPORT_REASONS,
  type RecordAttemptResponse,
  type ReportRequest,
  type ReviewItem,
  SERVER_SCORED_KINDS,
  UnknownQuestionError,
  bangkokDay,
  checkAnswerSet,
  isDayKey,
  scoreAnswers,
  xpFor,
} from '@beeready/shared';
import { type Context, Hono } from 'hono';

import { createAuth } from './auth';
import { type Content, currentContent, isContentUnavailable, requestedContent } from './content';
import { countingD1 } from './counting-d1';
import { type Env, googleEnabled, lineEnabled } from './env';
import { GUEST_INACTIVE_DAYS, cleanupGuests, isDryRun } from './guest-cleanup';
import { type QuestionReport, type ScoredAttempt, type UserProgress, isProgressChanged } from './progress-do';
import { servePacks } from './public-packs';

export { UserProgress } from './progress-do';

/**
 * One Worker:
 * - static assets (the Expo web export in ../app/dist) are served by Workers static assets
 *   *before* this code runs, except for /api/* and /packs/* (runWorkerFirst in cloudflare.config.ts);
 * - /packs/* is the catalog and the public packs, from the content bucket (public-packs.ts);
 * - /api/auth/* is Better Auth (D1); the rest of /api/* is BeeReady's API (Hono), with each
 *   user's progress in their own UserProgress Durable Object, and the question bank with its
 *   answer key read from the content bucket (content.ts).
 */
type AppEnv = { Bindings: Env };
const app = new Hono<AppEnv>().basePath('/api');

const ATTEMPT_KINDS: readonly AttemptKind[] = ['lesson', 'drill', 'placement', 'mock'];
/** A drill picks its questions from the whole practice pool: at most this many per set. */
const MAX_DRILL_ANSWERS = 20;

function progressNs(c: Context<AppEnv>): DurableObjectNamespace<UserProgress> {
  return progressOf(c.executionCtx as ExecutionContext);
}

function progressOf(ctx: ExecutionContext): DurableObjectNamespace<UserProgress> {
  return ctx.exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
}

function authFor(c: Context<AppEnv>, db?: D1Database) {
  return createAuth(c.env, { db, progress: progressNs(c) });
}

async function requireUser(c: Context<AppEnv>) {
  const session = await authFor(c).api.getSession({ headers: c.req.raw.headers });
  return session?.user ?? null;
}

const noStore = { 'Cache-Control': 'private, no-store' };
/**
 * A checked answer never changes for a given pack version, and it only repeats what this user was
 * just told, so the browser may keep it (never a shared cache): retrying a unit with the same
 * choices costs no request. One hour matches the browser cache of the packs themselves.
 */
const checkCache = { 'Cache-Control': 'private, max-age=3600' };

// Defense in depth: Better Auth only checks Origin when cookies are present, so a cross-site page
// could POST someone else's ID token (login CSRF). Browsers always send Origin on fetch POSTs.
app.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const origin = c.req.header('origin');
    if (origin && origin !== new URL(c.env.BETTER_AUTH_URL).origin) {
      return c.json({ error: 'invalid_origin' }, 403);
    }
  }
  await next();
});

// Every guest sign-up creates a D1 user: limit it per client IP (Workers rate-limit binding).
app.post('/auth/sign-in/anonymous', async (c, next) => {
  const key = c.req.header('cf-connecting-ip') ?? 'local';
  const { success } = await c.env.GUEST_SIGNUP_LIMIT.limit({ key });
  if (!success) return c.json({ error: 'too_many_requests' }, 429, { 'Retry-After': '60' });
  await next();
});

app.on(['GET', 'POST'], '/auth/*', (c) => authFor(c).handler(c.req.raw));

app.get('/features', (c) => {
  const body: FeaturesResponse = {
    google: googleEnabled(c.env),
    line: lineEnabled(c.env),
    env: new URL(c.env.BETTER_AUTH_URL).hostname,
  };
  return c.json(body, 200, { 'Cache-Control': 'public, max-age=60' });
});

app.get('/me', async (c) => {
  const { db, count } = countingD1(c.env.DB);
  const session = await authFor(c, db).api.getSession({ headers: c.req.raw.headers });
  const body: MeResponse = session
    ? {
        user: {
          id: session.user.id,
          name: session.user.name,
          image: session.user.image ?? null,
          isAnonymous: !!(session.user as { isAnonymous?: boolean | null }).isAnonymous,
        },
        sessionSource: count() === 0 ? 'cookie-cache' : 'database',
      }
    : { user: null };
  return c.json(body, 200, noStore);
});

app.get('/progress', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  // The summary needs the live catalog: load it here, so an empty bucket is a clean 503 before
  // the Durable Object is called (it then finds the same version in its isolate's cache).
  await currentContent(c.env);
  const summary = await progressNs(c).getByName(user.id).getSummary(user.id, Date.now());
  return c.json(summary, 200, noStore);
});

app.put('/profile', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body = await c.req.json().catch(() => null);
  const profile = parseProfile(await currentContent(c.env), body);
  if (!profile) return c.json({ error: 'invalid_profile' }, 400, noStore);
  const summary = await progressNs(c).getByName(user.id).saveProfile(user.id, profile, Date.now());
  return c.json(summary, 200, noStore);
});

/**
 * Practice-mode feedback for one answer: whether it is right, the right choice and the explanation.
 * The browser's packs have no answers, so this is the only way to learn one before a set is sent,
 * and it answers practice questions only (never a mock exam's). Rate-limited per user.
 */
app.get('/check', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const { success } = await c.env.ANSWER_CHECK_LIMIT.limit({ key: user.id });
  if (!success) return c.json({ error: 'too_many_checks' }, 429, { ...noStore, 'Retry-After': '60' });
  // v = the catalog version the lesson was loaded from (absent: the pre-R2 version).
  const content = await requestedContent(c.env, c.req.query('v'));
  if (!content) return c.json({ error: 'invalid_version' }, 400, noStore);
  const question = content.checkableQuestion(c.req.query('q') ?? '');
  if (!question) return c.json({ error: 'not_checkable' }, 404, noStore);
  const raw = c.req.query('c') ?? '';
  const choice = /^\d{1,2}$/.test(raw) ? Number(raw) : -1;
  if (choice < 0 || choice >= question.choices.length) return c.json({ error: 'invalid_choice' }, 400, noStore);
  const body: CheckResponse = {
    questionId: question.id,
    choice,
    correct: choice === question.answerIndex,
    answerIndex: question.answerIndex,
    explanation: question.explanation,
  };
  return c.json(body, 200, checkCache);
});

app.post('/attempts', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body = (await c.req.json().catch(() => null)) as AttemptRequest | null;
  const now = Date.now();
  const version = body?.catalogVersion;
  if (version !== undefined && typeof version !== 'number') return c.json({ error: 'invalid_version' }, 400, noStore);
  const content = await requestedContent(c.env, version);
  if (!content) return c.json({ error: 'invalid_version' }, 400, noStore);
  await currentContent(c.env);
  const result = scoreRequest(content, body, now);
  if ('error' in result) return c.json({ error: result.error }, 400, noStore);
  const saved = await progressNs(c).getByName(user.id).recordAttempt(user.id, result.attempt, now);
  if ('error' in saved) return c.json({ error: saved.error }, 409, noStore);
  // Mock exams and placement get no feedback until submit, and the browser cannot score them: send
  // the scored questions with their answers now that the set is in. A retry of the same attempt ID
  // sends the same answers, so the review is rebuilt from this request's scoring.
  const response: RecordAttemptResponse = SERVER_SCORED_KINDS.includes(result.attempt.kind)
    ? { ...saved, review: reviewOf(content, result.attempt) }
    : saved;
  return c.json(response, saved.duplicate ? 200 : 201, noStore);
});

app.post('/reports', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body = (await c.req.json().catch(() => null)) as ReportRequest | null;
  const content = body && typeof body === 'object' && (body.catalogVersion === undefined || typeof body.catalogVersion === 'number')
    ? await requestedContent(c.env, body.catalogVersion)
    : null;
  if (
    !body ||
    !content ||
    typeof body.questionId !== 'string' ||
    !content.hasQuestion(body.questionId) ||
    !(REPORT_REASONS as readonly string[]).includes(body.reason)
  ) {
    return c.json({ error: 'invalid_report' }, 400, noStore);
  }
  const note = typeof body.note === 'string' ? body.note.slice(0, 500) : null;
  // The version the question was shown from: a question ID can name a different revision in each.
  const report: QuestionReport = {
    id: crypto.randomUUID(),
    questionId: body.questionId,
    catalogVersion: content.version,
    reason: body.reason,
    note,
    createdAt: Date.now(),
  };
  const outcome = await progressNs(c).getByName(user.id).addReport(report);
  if (outcome === 'limited') return c.json({ error: 'too_many_reports' }, 429, noStore);
  // Structured log, once per user, question and catalog version: Workers Logs (observability) is
  // where reports are reviewed until the admin exists.
  if (outcome === 'created') console.log(JSON.stringify({ event: 'question_report', ...report, userId: user.id }));
  return c.json({ ok: true }, outcome === 'created' ? 201 : 200, noStore);
});

app.post('/progress/reset', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  await progressNs(c).getByName(user.id).erase();
  return c.json({ ok: true }, 200, noStore);
});

app.get('/health', (c) => c.json({ ok: true, env: new URL(c.env.BETTER_AUTH_URL).hostname }));

app.notFound((c) => c.json({ error: 'not_found' }, 404));

// The content bucket is empty or unreachable: say so, and log why (no user data in the line).
app.onError((err, c) => {
  // The user's object was reset or moved to another account while this call waited for content:
  // nothing was written, and the app sends a queued set again (to the signed-in account after a move).
  if (isProgressChanged(err)) return c.json({ error: 'progress_changed' }, 503, { ...noStore, 'Retry-After': '1' });
  if (!isContentUnavailable(err)) throw err;
  console.error(JSON.stringify({ event: 'content_unavailable', path: c.req.path, message: err.message }));
  return c.json({ error: 'content_unavailable' }, 503, { ...noStore, 'Retry-After': '30' });
});

export default {
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname.startsWith('/packs/')) return servePacks(request, env);
    return app.fetch(request, env, ctx);
  },
  /** Daily Cron Trigger (cloudflare.config.ts): delete guests inactive for 90 days. */
  async scheduled(_controller, env, ctx) {
    const result = await cleanupGuests(env.DB, progressOf(ctx), { dryRun: isDryRun(env.GUEST_CLEANUP_DRY_RUN) });
    // Counts only: no user IDs or emails in the logs.
    console.log(JSON.stringify({ event: 'guest_cleanup', inactiveDays: GUEST_INACTIVE_DAYS, ...result }));
  },
} satisfies ExportedHandler<Env>;

// ---- validation and scoring -----------------------------------------------------------------------

function parseProfile(content: Content, body: unknown): Profile | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.examId !== 'string' || !content.getExam(b.examId)) return null;
  if (b.examDate !== null && !isDayKey(b.examDate)) return null;
  if (b.startMode !== 'scratch' && b.startMode !== 'placement') return null;
  if (!(DAILY_GOALS as readonly unknown[]).includes(b.dailyGoal)) return null;
  // `unlocked` and `placementPct` from the client are ignored: the Durable Object keeps its own,
  // derived from placement attempts it scored.
  return {
    examId: b.examId,
    examDate: b.examDate as string | null,
    startMode: b.startMode,
    dailyGoal: b.dailyGoal as Profile['dailyGoal'],
    unlocked: {},
    placementPct: null,
    updatedAt: Date.now(),
  };
}

/** Validates and scores a set against `content`, the catalog version it was played on. */
export function scoreRequest(content: Content, body: AttemptRequest | null, now: number): { attempt: ScoredAttempt } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'invalid_body' };
  if (typeof body.id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.id)) return { error: 'invalid_id' };
  if (!ATTEMPT_KINDS.includes(body.kind)) return { error: 'invalid_kind' };
  const exam = typeof body.examId === 'string' ? content.getExam(body.examId) : undefined;
  if (!exam) return { error: 'invalid_exam' };
  if (typeof body.setId !== 'string') return { error: 'invalid_set' };
  const allowed = content.allowedQuestionIds(exam, body.kind, body.setId);
  if (!allowed) return { error: 'invalid_set' };
  if (!Array.isArray(body.answers)) return { error: 'invalid_answers' };
  for (const a of body.answers) {
    if (!a || typeof a !== 'object' || typeof a.questionId !== 'string') return { error: 'invalid_answers' };
  }
  // Lessons, placement and mocks must answer exactly their set (unanswered = choice null), so a
  // partial set cannot score as a perfect one. Drills pick a few questions from the pool.
  const problem = checkAnswerSet(body.answers, allowed, body.kind === 'drill' ? 'subset' : 'exact', MAX_DRILL_ANSWERS);
  if (problem === 'unexpected') return { error: 'question_not_in_set' };
  if (problem) return { error: `answers_${problem}` };
  let score;
  try {
    score = scoreAnswers(
      // allowedQuestionIds() only returns IDs from this version's packs, so the key has them all.
      new Map([...allowed].map((id) => [id, content.answerKey(id)!])),
      body.answers,
    );
  } catch (e) {
    if (e instanceof UnknownQuestionError) return { error: 'invalid_choice' };
    throw e;
  }
  // Clamp client clocks: a set finished up to 7 days ago (sent late from an offline queue) still
  // counts for the day it was finished; anything in the future counts as now.
  const finishedAt = Number.isFinite(body.finishedAt) ? Math.min(Math.max(body.finishedAt, now - 7 * 86_400_000), now) : now;
  const startedAt = Number.isFinite(body.startedAt) ? Math.min(body.startedAt, finishedAt) : finishedAt;
  const limit = body.kind === 'mock' ? (content.mockTimeLimitSec(exam, body.setId) ?? 3600) + 60 : 2 * 3600;
  const durationSec = Math.max(0, Math.min(limit, Math.round((finishedAt - startedAt) / 1000)));
  return {
    attempt: {
      id: body.id,
      kind: body.kind,
      examId: exam.id,
      setId: body.setId,
      startedAt,
      finishedAt,
      day: bangkokDay(finishedAt),
      durationSec,
      total: score.total,
      correct: score.correct,
      pct: score.pct,
      xp: xpFor(body.kind, score),
      bySubject: score.bySubject,
      byTopic: score.byTopic,
      answers: score.answers,
      catalogVersion: content.version,
    },
  };
}

function reviewOf(content: Content, attempt: ScoredAttempt): ReviewItem[] {
  // Every ID was scored from this version's packs, so each has a reveal.
  return attempt.answers.map((a) => ({ ...a, ...content.revealOf(a.questionId)! }));
}
