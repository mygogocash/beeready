import {
  type AttemptKind,
  type AttemptRequest,
  type CheckResponse,
  DAILY_GOALS,
  DATA_EXPORT_FORMAT,
  DELETE_CONFIRM_WORD,
  type DataExport,
  type DeleteAccountResponse,
  type ExportedAccount,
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
import { allowedQuestionIds, answerKey, checkableQuestion, getExam, mockTimeLimitSec, revealOf } from './content';
import { countingD1 } from './counting-d1';
import { type Env, googleEnabled, lineEnabled } from './env';
import { GUEST_INACTIVE_DAYS, cleanupGuests, isDryRun } from './guest-cleanup';
import { maintenanceOn, maintenanceResponse } from './maintenance';
import type { ScoredAttempt, UserProgress } from './progress-do';
import { deleteAccount, finishPurges } from './user-deletion';

export { UserProgress } from './progress-do';

/**
 * One Worker:
 * - static files (the Expo web export in ../app/dist: scripts, fonts, packs, icons) are served by
 *   Workers static assets *before* this code runs; the app's pages come through this code first
 *   (runWorkerFirst in cloudflare.config.ts) only so that maintenance mode can answer them, and
 *   are otherwise passed straight to the static assets;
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

/**
 * The signed-in user, or null. `fresh` skips the 5-minute session cookie cache and checks the
 * session in D1: every write uses it, so a device whose cookie cache outlives a deleted account (or
 * a signed-out session) cannot write data for that user. Reads may use the cache.
 */
async function requireSession(c: Context<AppEnv>, opts: { fresh?: boolean } = {}) {
  return authFor(c).api.getSession({
    headers: c.req.raw.headers,
    ...(opts.fresh ? { query: { disableCookieCache: true } } : {}),
  });
}

async function requireUser(c: Context<AppEnv>, opts: { fresh?: boolean } = {}) {
  return (await requireSession(c, opts))?.user ?? null;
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
  const summary = await progressNs(c).getByName(user.id).getSummary(user.id, Date.now());
  return c.json(summary, 200, noStore);
});

app.put('/profile', async (c) => {
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body = await c.req.json().catch(() => null);
  const profile = parseProfile(body);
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
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body = (await c.req.json().catch(() => null)) as AttemptRequest | null;
  const now = Date.now();
  const result = scoreRequest(body, now);
  if ('error' in result) return c.json({ error: result.error }, 400, noStore);
  const saved = await progressNs(c).getByName(user.id).recordAttempt(user.id, result.attempt, now);
  if ('error' in saved) return c.json({ error: saved.error }, 409, noStore);
  // Mock exams and placement get no feedback until submit, and the browser cannot score them: send
  // the scored questions with their answers now that the set is in. A retry of the same attempt ID
  // sends the same answers, so the review is rebuilt from this request's scoring.
  const response: RecordAttemptResponse = SERVER_SCORED_KINDS.includes(result.attempt.kind)
    ? { ...saved, review: reviewOf(result.attempt) }
    : saved;
  return c.json(response, saved.duplicate ? 200 : 201, noStore);
});

app.post('/reports', async (c) => {
  const user = await requireUser(c, { fresh: true });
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
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  await progressNs(c).getByName(user.id).erase();
  return c.json({ ok: true }, 200, noStore);
});

/**
 * Delete my account (PDPA right to erasure), for guests and Google users alike: the Better Auth
 * user, sessions and sign-in accounts in D1, any other per-user D1 rows, and the progress Durable
 * Object (user-deletion.ts, the same path as the 90-day guest clean-up). The body must carry the
 * word the learner typed: { "confirm": "ลบ" }. Then this browser's session cookies are cleared.
 *
 * A repeat of the request (say the response was lost) finds no session and gets 401; nothing is
 * left to delete. Another device of the same user is signed out too: its sessions are gone, and its
 * writes check the session in D1 (requireSession `fresh`).
 */
app.post('/account/delete', async (c) => {
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body = (await c.req.json().catch(() => null)) as { confirm?: unknown } | null;
  const confirm = typeof body?.confirm === 'string' ? body.confirm.normalize('NFC').trim() : '';
  if (confirm !== DELETE_CONFIRM_WORD) return c.json({ error: 'confirm_required' }, 400, noStore);

  const guest = !!(user as { isAnonymous?: boolean | null }).isAnonymous;
  const { usersDeleted, progressErased } = await deleteAccount(c.env.DB, progressNs(c), user.id);
  // Counts only: no user ID or email in the logs.
  console.log(JSON.stringify({ event: 'account_deleted', guest, usersDeleted, progressErased }));

  // Better Auth's sign-out answers with the expired session cookies (the session rows are gone).
  const signedOut = await authFor(c).api.signOut({ headers: c.req.raw.headers, returnHeaders: true });
  for (const cookie of signedOut.headers.getSetCookie()) c.header('Set-Cookie', cookie, { append: true });
  const response: DeleteAccountResponse = { ok: true, progressErased };
  return c.json(response, 200, noStore);
});

/**
 * Download my data (PDPA right of access): everything BeeReady keeps about this learner as one
 * JSON file (DataExport in packages/shared). No tokens, no answer key. Rate-limited per user.
 */
app.get('/account/export', async (c) => {
  const session = await requireSession(c, { fresh: true });
  if (!session) return c.json({ error: 'unauthorized' }, 401, noStore);
  const { user } = session;
  const { success } = await c.env.EXPORT_LIMIT.limit({ key: user.id });
  if (!success) return c.json({ error: 'too_many_exports' }, 429, { ...noStore, 'Retry-After': '60' });

  const now = Date.now();
  const [account, progress] = await Promise.all([
    exportAccount(c.env.DB, user.id, session.session.id),
    progressNs(c).getByName(user.id).exportForLearner(now),
  ]);
  if (!account) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body: DataExport = {
    format: DATA_EXPORT_FORMAT,
    version: 1,
    exportedAt: new Date(now).toISOString(),
    about: EXPORT_ABOUT,
    account,
    ...progress,
  };
  return c.body(JSON.stringify(body, null, 2), 200, {
    ...noStore,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="beeready-data-${bangkokDay(now)}.json"`,
    'X-Content-Type-Options': 'nosniff',
  });
});

app.get('/health', (c) => c.json({ ok: true, env: new URL(c.env.BETTER_AUTH_URL).hostname, maintenance: maintenanceOn(c.env.MAINTENANCE) }));

app.notFound((c) => c.json({ error: 'not_found' }, 404));

export default {
  async fetch(request, env, ctx) {
    if (maintenanceOn(env.MAINTENANCE)) {
      const closed = maintenanceResponse(request);
      if (closed) return closed;
    }
    const { pathname } = new URL(request.url);
    // App pages come here only for maintenance mode (runWorkerFirst): hand them to the static assets.
    if (env.ASSETS && pathname !== '/api' && !pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    return app.fetch(request, env, ctx);
  },
  /**
   * Daily Cron Trigger (cloudflare.config.ts): finish deletions that stopped halfway (an account
   * deletion whose erase failed), then delete guests inactive for 90 days.
   */
  async scheduled(_controller, env, ctx) {
    const purged = await finishPurges(env.DB, progressOf(ctx));
    // Counts only: no user IDs or emails in the logs.
    if (purged.erased + purged.eraseFailed + purged.skipped > 0) console.log(JSON.stringify({ event: 'purge_queue', ...purged }));
    const result = await cleanupGuests(env.DB, progressOf(ctx), { dryRun: isDryRun(env.GUEST_CLEANUP_DRY_RUN) });
    console.log(JSON.stringify({ event: 'guest_cleanup', inactiveDays: GUEST_INACTIVE_DAYS, ...result }));
  },
} satisfies ExportedHandler<Env>;

// ---- account data export ----------------------------------------------------------------------------

const EXPORT_ABOUT =
  'ไฟล์นี้คือข้อมูลทั้งหมดที่ BeeReady เก็บเกี่ยวกับคุณ ณ เวลาที่ดาวน์โหลด ได้แก่ บัญชีและอุปกรณ์ที่เข้าสู่ระบบ การตั้งค่าการสอบ สถิติ ' +
  'ประวัติการฝึกและการสอบเสมือนจริง (ข้อที่คุณเลือกและผลว่าถูกหรือผิด) และรายงานปัญหาข้อสอบที่คุณส่ง ไม่มีเฉลยหรือคำอธิบายข้อสอบ ' +
  'และไม่มีรหัสเข้าสู่ระบบใด ๆ เวลาทั้งหมดเป็นเวลาสากล (UTC)';

/** Placeholder addresses Better Auth needs (guests, LINE without the email permission): not real. */
const PLACEHOLDER_EMAIL = /@[a-z0-9.-]+\.beeready\.invalid$/i;

/** The D1 part of the export: user, sign-in methods and sessions, never a token or secret. */
async function exportAccount(db: D1Database, userId: string, currentSessionId: string): Promise<ExportedAccount | null> {
  const [users, accounts, sessions] = await db.batch([
    db.prepare(`SELECT id, name, email, image, created_at, updated_at, is_anonymous FROM user WHERE id = ?`).bind(userId),
    db.prepare(`SELECT provider_id, account_id, created_at FROM account WHERE user_id = ? ORDER BY created_at`).bind(userId),
    db
      .prepare(`SELECT id, created_at, updated_at, expires_at, ip_address, user_agent FROM session WHERE user_id = ? ORDER BY created_at`)
      .bind(userId),
  ]);
  type UserRow = { id: string; name: string; email: string; image: string | null; created_at: number; updated_at: number; is_anonymous: number | null };
  const u = (users!.results as UserRow[])[0];
  if (!u) return null;
  const iso = (ms: number) => new Date(ms).toISOString();
  return {
    id: u.id,
    name: u.name,
    email: PLACEHOLDER_EMAIL.test(u.email) ? null : u.email,
    isGuest: !!u.is_anonymous,
    image: u.image,
    createdAt: iso(u.created_at),
    updatedAt: iso(u.updated_at),
    signInMethods: (accounts!.results as { provider_id: string; account_id: string; created_at: number }[]).map((a) => ({
      provider: a.provider_id,
      accountId: a.account_id,
      createdAt: iso(a.created_at),
    })),
    sessions: (
      sessions!.results as { id: string; created_at: number; updated_at: number; expires_at: number; ip_address: string | null; user_agent: string | null }[]
    ).map((s) => ({
      createdAt: iso(s.created_at),
      updatedAt: iso(s.updated_at),
      expiresAt: iso(s.expires_at),
      ipAddress: s.ip_address,
      userAgent: s.user_agent,
      current: s.id === currentSessionId,
    })),
  };
}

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
