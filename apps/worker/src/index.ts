import {
  type AttemptKind,
  type AttemptRequest,
  DAILY_GOALS,
  type FeaturesResponse,
  type MeResponse,
  type Profile,
  REPORT_REASONS,
  type ReportRequest,
  UnknownQuestionError,
  bangkokDay,
  isDayKey,
  scoreAnswers,
  xpFor,
} from '@beeready/shared';
import { type Context, Hono } from 'hono';

import { createAuth } from './auth';
import { allowedQuestionIds, getExam, mockTimeLimitSec } from './content';
import { countingD1 } from './counting-d1';
import { type Env, googleEnabled, lineEnabled } from './env';
import type { ScoredAttempt, UserProgress } from './progress-do';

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
const MAX_ANSWERS = 100;

function progressNs(c: Context<AppEnv>): DurableObjectNamespace<UserProgress> {
  return (c.executionCtx as ExecutionContext).exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
}

function authFor(c: Context<AppEnv>, db?: D1Database) {
  return createAuth(c.env, { db, progress: progressNs(c) });
}

async function requireUser(c: Context<AppEnv>) {
  const session = await authFor(c).api.getSession({ headers: c.req.raw.headers });
  return session?.user ?? null;
}

const noStore = { 'Cache-Control': 'private, no-store' };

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
  return c.json(summary, 200, noStore);
});

app.post('/attempts', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body = (await c.req.json().catch(() => null)) as AttemptRequest | null;
  const now = Date.now();
  const result = scoreRequest(body, now);
  if ('error' in result) return c.json({ error: result.error }, 400, noStore);
  const saved = await progressNs(c).getByName(user.id).recordAttempt(user.id, result.attempt, now);
  return c.json(saved, saved.duplicate ? 200 : 201, noStore);
});

app.post('/reports', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body = (await c.req.json().catch(() => null)) as ReportRequest | null;
  if (
    !body ||
    typeof body.questionId !== 'string' ||
    body.questionId.length > 40 ||
    !(REPORT_REASONS as readonly string[]).includes(body.reason)
  ) {
    return c.json({ error: 'invalid_report' }, 400, noStore);
  }
  const note = typeof body.note === 'string' ? body.note.slice(0, 500) : null;
  const report = { id: crypto.randomUUID(), questionId: body.questionId, reason: body.reason, note, createdAt: Date.now() };
  await progressNs(c).getByName(user.id).addReport(report);
  // Structured log: Workers Logs (observability) is where reports are reviewed until the admin exists.
  console.log(JSON.stringify({ event: 'question_report', ...report, userId: user.id }));
  return c.json({ ok: true }, 201, noStore);
});

app.post('/progress/reset', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  await progressNs(c).getByName(user.id).erase();
  return c.json({ ok: true }, 200, noStore);
});

app.get('/health', (c) => c.json({ ok: true, env: new URL(c.env.BETTER_AUTH_URL).hostname }));

app.notFound((c) => c.json({ error: 'not_found' }, 404));

export default app;

// ---- validation and scoring -----------------------------------------------------------------------

function parseProfile(body: unknown): Profile | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.examId !== 'string' || !getExam(b.examId)) return null;
  if (b.examDate !== null && !isDayKey(b.examDate)) return null;
  if (b.startMode !== 'scratch' && b.startMode !== 'placement') return null;
  if (!(DAILY_GOALS as readonly unknown[]).includes(b.dailyGoal)) return null;
  const unlocked: Record<string, number> = {};
  if (b.unlocked && typeof b.unlocked === 'object') {
    for (const [k, v] of Object.entries(b.unlocked as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 20 && k.length <= 40) unlocked[k] = v;
    }
  }
  const placementPct =
    typeof b.placementPct === 'number' && b.placementPct >= 0 && b.placementPct <= 100 ? Math.round(b.placementPct) : null;
  return {
    examId: b.examId,
    examDate: b.examDate as string | null,
    startMode: b.startMode,
    dailyGoal: b.dailyGoal as Profile['dailyGoal'],
    unlocked,
    placementPct,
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
  if (!Array.isArray(body.answers) || body.answers.length === 0 || body.answers.length > MAX_ANSWERS) {
    return { error: 'invalid_answers' };
  }
  for (const a of body.answers) {
    if (!a || typeof a.questionId !== 'string' || !allowed.has(a.questionId)) return { error: 'question_not_in_set' };
  }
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

import { answerKey } from './content';
function answerKeyFor(id: string) {
  return answerKey.get(id);
}
