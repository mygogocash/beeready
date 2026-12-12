import {
  type AttemptKind,
  type AttemptRequest,
  type CheckResponse,
  DAILY_GOALS,
  type DisplayNameRequest,
  type FeaturesResponse,
  type MeResponse,
  type Profile,
  RANKING_DAILY_XP_CAP,
  RANKING_TOP,
  RANKING_WEEKS,
  REPORT_REASONS,
  type RankingResponse,
  type RankingWeekParam,
  type RecordAttemptResponse,
  type ReportRequest,
  type ReviewItem,
  SERVER_SCORED_KINDS,
  UnknownQuestionError,
  bangkokDay,
  checkAnswerSet,
  isDayKey,
  previousWeekId,
  scoreAnswers,
  validateDisplayName,
  weekFinal,
  weekIdOf,
  weekRange,
  xpFor,
} from '@beeready/shared';
import { type Context, Hono } from 'hono';

import { createAuth } from './auth';
import { allowedQuestionIds, answerKey, checkableQuestion, getExam, mockTimeLimitSec, revealOf } from './content';
import { countingD1 } from './counting-d1';
import { type Env, googleEnabled, lineEnabled } from './env';
import { GUEST_INACTIVE_DAYS, cleanupGuests, isDryRun } from './guest-cleanup';
import { type Standings, leaderboards } from './leaderboard-do';
import type { ScoredAttempt, UserProgress } from './progress-do';

export { WeeklyLeaderboard } from './leaderboard-do';
export { UserProgress } from './progress-do';

/**
 * One Worker:
 * - static assets (the Expo web export in ../app/dist) are served by Workers static assets
 *   *before* this code runs, except for /api/* (runWorkerFirst in cloudflare.config.ts);
 * - /api/auth/* is Better Auth (D1); the rest of /api/* is BeeReady's API (Hono), with each
 *   user's progress in their own UserProgress Durable Object.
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
/**
 * The board: short, browser-only caching (never a shared cache, and per signed-in user). The app
 * adds its own attempt count to the URL, so a set it has just finished is never hidden by it. A
 * settled (final) week cannot change any more, so it is cached a little longer.
 */
const rankingCache = {
  open: { 'Cache-Control': 'private, max-age=30', Vary: 'Cookie' },
  final: { 'Cache-Control': 'private, max-age=300', Vary: 'Cookie' },
};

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
  const summary = await progressNs(c).getByName(user.id).getSummary(user.id, Date.now());
  return c.json(summary, 200, noStore);
});

app.put('/profile', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body = await c.req.json().catch(() => null);
  const profile = parseProfile(body);
  if (!profile) return c.json({ error: 'invalid_profile' }, 400, noStore);
  const summary = await progressNs(c).getByName(user.id).saveProfile(user.id, profile, Date.now());
  // A guest being moved to (or already moved to) an account: the app saves it to the account.
  if ('error' in summary) return c.json({ error: 'session_moved' }, 401, noStore);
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
  const question = checkableQuestion(c.req.query('q') ?? '');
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
  const result = scoreRequest(body, now);
  if ('error' in result) return c.json({ error: result.error }, 400, noStore);
  const saved = await progressNs(c).getByName(user.id).recordAttempt(user.id, result.attempt, now);
  // A guest being moved to their account: the app checks its session and sends the set again.
  if ('error' in saved && saved.error === 'moved') return c.json({ error: 'session_moved' }, 401, noStore);
  if ('error' in saved) return c.json({ error: saved.error }, 409, noStore);
  // Mock exams and placement get no feedback until submit, and the browser cannot score them: send
  // the scored questions with their answers now that the set is in. A retry of the same attempt ID
  // sends the same set and answers (UserProgress refuses anything else under a used ID), so the
  // review is rebuilt from this request's scoring.
  const response: RecordAttemptResponse = SERVER_SCORED_KINDS.includes(result.attempt.kind)
    ? { ...saved, review: reviewOf(result.attempt) }
    : saved;
  return c.json(response, saved.duplicate ? 200 : 201, noStore);
});

app.post('/reports', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body = (await c.req.json().catch(() => null)) as ReportRequest | null;
  if (
    !body ||
    typeof body.questionId !== 'string' ||
    !answerKey.has(body.questionId) ||
    !(REPORT_REASONS as readonly string[]).includes(body.reason)
  ) {
    return c.json({ error: 'invalid_report' }, 400, noStore);
  }
  const note = typeof body.note === 'string' ? body.note.slice(0, 500) : null;
  const report = { id: crypto.randomUUID(), questionId: body.questionId, reason: body.reason, note, createdAt: Date.now() };
  const outcome = await progressNs(c).getByName(user.id).addReport(report);
  if (outcome === 'limited') return c.json({ error: 'too_many_reports' }, 429, noStore);
  // Structured log, once per user and question: Workers Logs (observability) is where reports are
  // reviewed until the admin exists.
  if (outcome === 'created') console.log(JSON.stringify({ event: 'question_report', ...report, userId: user.id }));
  return c.json({ ok: true }, outcome === 'created' ? 201 : 200, noStore);
});

app.post('/progress/reset', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  // The weekly-league ledger stays (see UserProgress.erase): a reset cannot earn ranked XP again.
  const result = await progressNs(c).getByName(user.id).erase({ keepRanking: true });
  if ('error' in result) return c.json({ error: 'session_moved' }, 401, noStore);
  return c.json({ ok: true }, 200, noStore);
});

/**
 * The weekly XP league: the top 50 of the current or previous Bangkok week, the caller's own place
 * (even outside the top 50) and the time left. Names only: no user ID, email or Google name.
 */
app.get('/ranking', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const which = (c.req.query('week') ?? 'current') as RankingWeekParam;
  if (!RANKING_WEEKS.includes(which)) return c.json({ error: 'invalid_week' }, 400, noStore);
  const now = Date.now();
  const current = weekIdOf(now);
  const week = which === 'current' ? current : previousWeekId(current);
  // Sends this user's queued XP and name first, so a set they just finished (also one just before
  // Monday 00:00, for the previous week) is on the board they see.
  const { name } = await progressNs(c).getByName(user.id).prepareRanking(user.id);
  const standings = await leaderboards(c.executionCtx.exports).getByName(week).standings(week, user.id, RANKING_TOP);
  const { body, headers } = rankingBody(week, now, standings, name);
  return c.json(body, 200, headers);
});

/** GET /api/ranking's body and caching for a week's standings read at `now` (exported for tests). */
export function rankingBody(
  week: string,
  now: number,
  standings: Standings,
  name: string,
): { body: RankingResponse; headers: Record<string, string> } {
  const range = weekRange(week);
  const final = weekFinal(week, now);
  const body: RankingResponse = {
    week: { id: week, startsAt: range.start, endsAt: range.end, final },
    msLeft: Math.max(0, range.end - now),
    dailyCap: RANKING_DAILY_XP_CAP,
    players: standings.players,
    top: standings.top,
    me: standings.me
      ? { rank: standings.me.rank, xp: standings.me.xp, name, inTop: standings.top.some((r) => r.me) }
      : { rank: null, xp: 0, name, inTop: false },
  };
  return { body, headers: final ? rankingCache.final : rankingCache.open };
}

/** The name on the weekly board: validated here (length, characters, profanity) and in the object. */
app.put('/display-name', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body = (await c.req.json().catch(() => null)) as DisplayNameRequest | null;
  if (!body || typeof body !== 'object' || !('name' in body)) return c.json({ error: 'invalid_name', reason: 'empty' }, 400, noStore);
  let name: string | null = null;
  if (body.name !== null) {
    const check = validateDisplayName(body.name);
    if (!check.ok) return c.json({ error: 'invalid_name', reason: check.error }, 400, noStore);
    name = check.name;
  }
  const result = await progressNs(c).getByName(user.id).setDisplayName(user.id, name, Date.now());
  if ('error' in result && result.error === 'moved') return c.json({ error: 'session_moved' }, 401, noStore);
  if ('error' in result) return c.json({ error: result.error }, 429, { ...noStore, 'Retry-After': '3600' });
  return c.json(result, 200, noStore);
});

app.get('/health', (c) => c.json({ ok: true, env: new URL(c.env.BETTER_AUTH_URL).hostname }));

app.notFound((c) => c.json({ error: 'not_found' }, 404));

export default {
  fetch: app.fetch,
  /** Daily Cron Trigger (cloudflare.config.ts): delete guests inactive for 90 days. */
  async scheduled(_controller, env, ctx) {
    const result = await cleanupGuests(env.DB, progressOf(ctx), { dryRun: isDryRun(env.GUEST_CLEANUP_DRY_RUN) });
    // Counts only: no user IDs or emails in the logs.
    console.log(JSON.stringify({ event: 'guest_cleanup', inactiveDays: GUEST_INACTIVE_DAYS, ...result }));
  },
} satisfies ExportedHandler<Env>;

// ---- validation and scoring -----------------------------------------------------------------------

function parseProfile(body: unknown): Profile | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.examId !== 'string' || !getExam(b.examId)) return null;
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

export function scoreRequest(body: AttemptRequest | null, now: number): { attempt: ScoredAttempt } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'invalid_body' };
  if (typeof body.id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.id)) return { error: 'invalid_id' };
  if (!ATTEMPT_KINDS.includes(body.kind)) return { error: 'invalid_kind' };
  const exam = typeof body.examId === 'string' ? getExam(body.examId) : undefined;
  if (!exam) return { error: 'invalid_exam' };
  if (typeof body.setId !== 'string') return { error: 'invalid_set' };
  const allowed = allowedQuestionIds(exam, body.kind, body.setId);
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
      // allowedQuestionIds() only returns IDs from the bundled packs, so the key has them all.
      new Map([...allowed].map((id) => [id, answerKeyFor(id)!])),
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
  const limit = body.kind === 'mock' ? (mockTimeLimitSec(exam, body.setId) ?? 3600) + 60 : 2 * 3600;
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
    },
  };
}

function answerKeyFor(id: string) {
  return answerKey.get(id);
}

function reviewOf(attempt: ScoredAttempt): ReviewItem[] {
  // Every ID was scored from the bundled packs, so each has a reveal.
  return attempt.answers.map((a) => ({ ...a, ...revealOf(a.questionId)! }));
}
