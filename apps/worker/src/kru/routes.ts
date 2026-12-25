/**
 * /api/kru/*: the ครูผู้ช่วย app (the approved designs).
 *
 * Every route needs a signed-in account; guests (the ก.พ. v1's anonymous sessions) get 403
 * account_required, because the new flow starts at log-in or register. Lessons, quizzes and
 * starting a set also need the free trial (or a plan): 403 trial_ended after it. Profile, calendar,
 * history and finished results stay open.
 *
 * Answers never leave the server before a quiz or set is submitted: questions go out through
 * publicQuestion(), and scoring happens here.
 */
import {
  type AnsweredQuestion,
  type CalendarMark,
  type KruAnalysisResponse,
  type KruAttempt,
  type KruAttemptResponse,
  type KruAttemptState,
  type KruCatalog,
  type KruCatalogResponse,
  type KruNoticesResponse,
  parseNoticePrefs,
  type KruFlashcardsResponse,
  type KruSnapshotChanged,
  type KruCalendarResponse,
  type KruDailyPlanResponse,
  type KruHistoryResponse,
  type KruLessonInfo,
  type KruLessonResponse,
  type KruPrintResponse,
  type KruSetPrintResponse,
  type PrintLesson,
  type KruLessonsResponse,
  type KruMeResponse,
  type KruMistakeItem,
  type KruMistakesResponse,
  type KruOpenAttemptResponse,
  type KruPartId,
  type KruProfile,
  type KruQuizResponse,
  type KruResultResponse,
  type KruSessionItem,
  type KruSessionsResponse,
  type KruStartMistakesRequest,
  type KeyedQuestion,
  type KruReviewItem,
  type KruSaveRequest,
  type KruSavedResponse,
  type KruSetInfo,
  type SignInProvider,
  type TrialStatus,
  bangkokDay,
  celebration,
  computeStreak,
  daysBetween,
  examCountdown,
  fullSetPct,
  isKruMajorId,
  isPass,
  kruAnalysis,
  kruPart,
  kruSubject,
  latestFullSet,
  lessonUnderstanding,
  nextNewSet,
  officialMarks,
  parseAttemptStamps,
  parseKruProfile,
  normalizeUsername,
  usernameError,
  parseMarkInput,
  partFocus,
  practiceHistory,
  printSections,
  setsOf,
  suggestPlan,
  timeLimitSec,
  trialStatus,
} from '@beeready/shared';
import { type Context, Hono } from 'hono';

import type { Env } from '../env';
import { PLACEHOLDER_EMAIL } from '../billing';
import { isChoosing, type SignupPick } from '../signup-plan';
import { deletePushToken, listNotices, loadPrefs, markRead, patchPrefs, savePrefs, savePushToken, validPushToken } from '../notices';
import { kruObjectName, type UserProgress } from '../progress-do';
import { promoConfig } from '../promo';
import { activeLearning, activeOfficialDates, loadSettings, maxDevices } from './settings';
import { catalog, kruQuestions, lessonContent, partOfSubject, publicQuestion } from './content';
import {
  findKruQuestions,
  listKruSets,
  loadDailyCandidateQuestions,
  resolveFlashcards,
  resolveKruCatalog,
  resolveLessonContent,
  resolveQuestionBook,
  resolveSetContent,
  resolveSetInfo,
} from './content-r2';
import { saveSource, type SourceInput } from '../funnel';
import type { KruOp, KruStore, ScoredKruAnswer, SnapshotRef, StoredAttempt } from './store';

export type AppEnv = { Bindings: Env };

interface SessionUser {
  id: string;
  name: string;
  email: string;
  createdAt: Date | string | number;
  isAnonymous?: boolean | null;
}

export interface KruDeps {
  /** The signed-in user (fresh = skip the session cookie cache; every write uses it). */
  // biome-ignore lint/suspicious/noExplicitAny: any route of this app
  user(c: Context<AppEnv, any, any>, opts?: { fresh?: boolean }): Promise<SessionUser | null>;
  /** Optional session-aware lookup returning both user and current session id. */
  // biome-ignore lint/suspicious/noExplicitAny: any route of this app
  userSession?(c: Context<AppEnv, any, any>, opts?: { fresh?: boolean }): Promise<{ user: SessionUser; sessionId: string } | null>;
  /** Optional check for whether the request's session cookie was evicted by the device limit. */
  isSessionEvicted?(db: D1Database, headers: Headers): Promise<boolean>;
  /** Optional active sessions list for the signed-in user. */
  listSessions?(db: D1Database, userId: string, currentSessionId: string): Promise<KruSessionItem[]>;
  /** Optional revocation of one session owned by the signed-in user. */
  revokeSession?(db: D1Database, userId: string, sessionId: string): Promise<boolean>;
  progress(ctx: ExecutionContext): DurableObjectNamespace<UserProgress>;
}

/** Parts open only to paid plans (a pass), never to the free trial or the launch promo. */
export const PAID_ONLY_PARTS: ReadonlySet<string> = new Set(['b']);
const noStore = { 'Cache-Control': 'private, no-store' };

/**
 * Claims `handle` (already normalised and well formed) for the learner in D1, where the handle is
 * the primary key: two learners can never hold the same one. Changing it frees the old one.
 * Returns false when someone else has it.
 */
async function claimUsername(db: D1Database, userId: string, handle: string): Promise<boolean> {
  const row = await db.prepare('SELECT user_id FROM kru_username WHERE handle = ?1').bind(handle).first<{ user_id: string }>();
  if (row) return row.user_id === userId;
  try {
    await db
      .prepare('INSERT INTO kru_username (handle, user_id, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(user_id) DO UPDATE SET handle = excluded.handle, created_at = excluded.created_at')
      .bind(handle, userId, Date.now())
      .run();
    return true;
  } catch (e) {
    // Taken by another learner between the read and the write.
    if (String(e).includes('UNIQUE')) return false;
    throw e;
  }
}
const USERNAME_TAKEN = { error: 'invalid_profile', fields: { username: 'มีคนใช้ชื่อนี้แล้ว ลองชื่ออื่น' } };

const PROFILE_KEYS = ['nickname', 'username', 'fullName', 'birthday', 'majorId', 'avatar', 'notebook'] as const;

/**
 * Writes that create attempts or reveal answers (lesson quiz, set start, submit) share the
 * per-user answer-check limit (60 a minute, far above a person), under a kru: key so the ก.พ.
 * checks keep their own count. Returns the 429 to send, or null.
 */
// biome-ignore lint/suspicious/noExplicitAny: any route of this app
async function rateLimited(c: Context<AppEnv, any, any>, userId: string): Promise<Response | null> {
  const { success } = await c.env.ANSWER_CHECK_LIMIT.limit({ key: `kru:${userId}` });
  return success ? null : c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
}
/**
 * Saves (profile, calendar, reading, test autosave) per learner: 60 a minute on their own key, far
 * above a person (the test autosaves at most one change in flight at a time); a refused autosave
 * is kept on the page and sent again.
 */
async function writeLimited(c: Context<AppEnv, any, any>, userId: string): Promise<Response | null> {
  const { success } = await c.env.ANSWER_CHECK_LIMIT.limit({ key: `kru-write:${userId}` });
  if (!success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
  await noteLearner(c.env.DB, userId);
  return null;
}

/** Learners already listed in kru_learner, as seen by this isolate (saves a D1 write per save). */
const listedLearners = new Set<string>();
const MAX_LISTED_LEARNERS = 5000;

/**
 * Lists the learner in kru_learner before the first write to their ครูผู้ช่วย object, so the
 * purge-queue cron can erase that object once the user is gone, whichever Worker deleted them
 * (user-deletion.ts, eraseOrphanKru).
 */
async function noteLearner(db: D1Database, userId: string): Promise<void> {
  if (listedLearners.has(userId)) return;
  await db.prepare(`INSERT INTO kru_learner (user_id, added_at) VALUES (?, ?) ON CONFLICT (user_id) DO NOTHING`).bind(userId, Date.now()).run();
  if (listedLearners.size >= MAX_LISTED_LEARNERS) {
    const oldest = listedLearners.values().next().value;
    if (oldest !== undefined) listedLearners.delete(oldest);
  }
  listedLearners.add(userId);
}
/**
 * Grace after the deadline for a submit in flight (slow network, the auto-submit at 0): its answers
 * count. Kept short, as answers in it are not proven to be from before the deadline, and above
 * the autosave cut-off (store.ts, 5 s) so that no save can land once the fallback below applies.
 */
const SUBMIT_GRACE_SEC = 15;
const MAX_BODY_ANSWERS = 300;

type Store = { [K in KruOp]: (input?: Parameters<KruStore[K]>[0]) => Promise<ReturnType<KruStore[K]>> };

export function storeFor(ns: DurableObjectNamespace<UserProgress>, userId: string): Store {
  const stub = ns.getByName(kruObjectName(userId));
  return new Proxy({} as Store, {
    get: (_t, op: string) => (input?: unknown) => (stub.kru as (op: string, input?: unknown) => Promise<unknown>)(op, input),
  });
}

function createdMs(u: SessionUser): number {
  const v = u.createdAt;
  return v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v);
}

function mapProvider(p: string | undefined): SignInProvider | null {
  return p === 'credential'
    ? 'email'
    : p === 'line' || p === 'google' || p === 'phone' || p === 'apple'
      ? p
      : null;
}

const PROVIDERS_SQL = `SELECT provider_id FROM account WHERE user_id = ? ORDER BY created_at`;
async function providersOf(db: D1Database, userId: string): Promise<SignInProvider[]> {
  const rows = await db.prepare(PROVIDERS_SQL).bind(userId).all<{ provider_id: string }>();
  return providersFrom(rows.results);
}
function providersFrom(results: { provider_id: string }[]): SignInProvider[] {
  const seen = new Set<SignInProvider>();
  for (const r of results) {
    const mapped = mapProvider(r.provider_id);
    if (mapped) seen.add(mapped);
  }
  return [...seen];
}

const MAX_BODY_BYTES = 64 * 1024;

/**
 * The request body as JSON, or null when it is not JSON or is over 64 KiB. The body is read only
 * up to that size (a larger one is cancelled, not buffered). With `emptyAs`, an absent or empty
 * body gives that value instead of null.
 */
async function readJson<T>(req: Request, emptyAs?: T): Promise<T | null> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!req.body) return emptyAs ?? null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  const text = new TextDecoder().decode(bytes);
  if (text.trim() === '') return emptyAs ?? null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** A saved-state reference from a body ({ epoch, seq }, whole numbers), or null. */
function snapshotRef(v: unknown): { epoch: number; seq: number } | null {
  const o = v as { epoch?: unknown; seq?: unknown } | null;
  return o && Number.isInteger(o.epoch) && Number.isInteger(o.seq) ? { epoch: o.epoch as number, seq: o.seq as number } : null;
}

/** 409 snapshot_changed: the page before saved after this one opened; merge into this state. */
function snapshotChanged(snap: { epoch: number; seq: number; state: KruAttemptState | null }): Response {
  const body: KruSnapshotChanged = { error: 'snapshot_changed', epoch: snap.epoch, seq: snap.seq, state: snap.state };
  return Response.json(body, { status: 409, headers: noStore });
}

/** Attempts that share the open/autosave/submit/review lifecycle. */
function isPracticeAttempt(a: StoredAttempt | null): a is StoredAttempt {
  return !!a && (a.kind === 'set' || a.kind === 'mistakes' || a.kind === 'daily');
}

/** The set an attempt belongs to: as in the catalog now (R2 or bundled), or as kept at its start once it left it. */
async function setInfoOf(env: Env, a: StoredAttempt): Promise<KruSetInfo | undefined> {
  if (a.kind === 'set') return (await resolveSetInfo(env, a.refId)) ?? ((a.info as KruSetInfo | null) ?? undefined);
  return (a.info as KruSetInfo | null) ?? undefined;
}

/** Deterministic daily question picker: weakest subjects first, then unanswered questions, seeded by Bangkok day. */
async function pickDailyQuestions(
  env: Env,
  target: number,
  answers: (AnsweredQuestion & { questionId?: string })[],
  day: string,
  now: number,
  majorId?: string | null,
): Promise<KeyedQuestion[]> {
  const resolved = await resolveKruCatalog(env);
  const analysis = kruAnalysis(resolved.catalog, answers, now, 7, activeLearning().subjectPassPct);
  const answeredIds = new Set(answers.map((a) => a.questionId).filter((id): id is string => typeof id === 'string'));
  const subjectRank = new Map<string, number>();
  const started = analysis.parts
    .flatMap((p) => p.subjects.filter((s) => s.pct !== null))
    .sort((a, b) => (a.pct as number) - (b.pct as number) || a.subjectId.localeCompare(b.subjectId));
  const unstarted = analysis.parts
    .flatMap((p) => p.subjects.filter((s) => s.pct === null))
    .sort((a, b) => a.subjectId.localeCompare(b.subjectId));
  const subjectOrder = [...started, ...unstarted].map((s) => s.subjectId);
  let rank = 0;
  for (const sid of subjectOrder) subjectRank.set(sid, rank++);

  const scoreId = (id: string): number => {
    const text = `${day}:${id}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h;
  };

  const candidates = await loadDailyCandidateQuestions(env, {
    majorId,
    subjectOrder,
    minCount: Math.max(target * 3, 60),
  });

  return candidates
    .sort((a, b) => {
      const ra = subjectRank.get(a.subjectId) ?? 999;
      const rb = subjectRank.get(b.subjectId) ?? 999;
      if (ra !== rb) return ra - rb;
      const ua = answeredIds.has(a.id) ? 1 : 0;
      const ub = answeredIds.has(b.id) ? 1 : 0;
      if (ua !== ub) return ua - ub;
      return scoreId(a.id) - scoreId(b.id) || a.id.localeCompare(b.id);
    })
    .slice(0, target);
}

/** Each subject's full marks in a part, as the catalog has them now. */
function subjectMarksOf(partId: string): Record<string, number> {
  return Object.fromEntries((kruPart(catalog, partId as KruPartId)?.subjects ?? []).map((s) => [s.id, s.fullMarks]));
}

/** The subject marks a full-set attempt kept at its start (none for older attempts: the catalog's). */
function pinnedMarksOf(a: StoredAttempt): Record<string, number> | undefined {
  const m = (a.info as { subjectMarks?: unknown } | null)?.subjectMarks;
  if (!m || typeof m !== 'object') return undefined;
  const ok = Object.values(m).every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  return ok ? (m as Record<string, number>) : undefined;
}

type QuestionBook = ReadonlyMap<string, KeyedQuestion>;

/**
 * The questions an attempt was started with. A content update between start and submit must not
 * change what a learner was shown, how their answers are scored or the เฉลย they see, so starts pin
 * the keyed questions; attempts from before pinning read today's content.
 */
async function bookOf(env: Env, a: { questionIds: string[]; questions?: unknown[] | null }): Promise<QuestionBook> {
  const pinned = new Map<string, KeyedQuestion>();
  for (const q of a.questions ?? []) {
    const k = q as KeyedQuestion;
    if (k && typeof k.id === 'string' && Array.isArray(k.choices) && Number.isInteger(k.answerIndex)) pinned.set(k.id, k);
  }
  if (a.questionIds.every((id) => pinned.has(id))) return pinned;
  return resolveQuestionBook(env, a.questionIds);
}

/** A short fingerprint of keyed questions (FNV-1a): changes when any question, choice or answer does. */
function revisionOf(questions: KeyedQuestion[]): string {
  const text = JSON.stringify(questions);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** The keyed questions to pin on a start, in order. */
function pinOf(ids: string[]): KeyedQuestion[] {
  return ids.map((id) => kruQuestions.get(id)!);
}

/** Resolves every quiz question of a lesson in order, checking R2 shards and bundled content. */
async function resolveLessonQuiz(
  env: Env,
  info: KruLessonInfo,
  quizIds: string[],
): Promise<{ questions: KeyedQuestion[]; book: QuestionBook } | null> {
  const found = await findKruQuestions(
    env,
    quizIds.map((id) => ({ id, partId: info.partId, subjectId: info.subjectId })),
    { preferR2: true },
  );
  const questions: KeyedQuestion[] = [];
  for (const id of quizIds) {
    const q = found.get(id);
    if (!q) return null;
    questions.push(q);
  }
  return { questions, book: found };
}

/** The revision of a lesson's quiz as served now (the lesson GET's quizRev); undefined if none. */
export function quizRevisionOf(lessonId: string): string | undefined {
  const content = lessonContent(lessonId);
  return content ? revisionOf(pinOf(content.doc.quiz)) : undefined;
}

/** Scores answers against the attempt's questions. Unknown or repeated ids make it invalid. */
function scoreFor(questionIds: string[], input: unknown, book: QuestionBook = kruQuestions): ScoredKruAnswer[] | null {
  if (!Array.isArray(input) || input.length > MAX_BODY_ANSWERS) return null;
  const allowed = new Set(questionIds);
  const choices = new Map<string, number | null>();
  for (const a of input as { questionId?: unknown; choice?: unknown }[]) {
    if (typeof a?.questionId !== 'string' || !allowed.has(a.questionId) || choices.has(a.questionId)) return null;
    const q = book.get(a.questionId)!;
    // Whole numbers only, never coerced (false or "1" are not choices); null or absent = skipped.
    const choice = a.choice === null || a.choice === undefined ? null : a.choice;
    if (choice !== null && !(typeof choice === 'number' && Number.isInteger(choice) && choice >= 0 && choice < q.choices.length)) return null;
    choices.set(a.questionId, choice);
  }
  return questionIds.map((id) => {
    const q = book.get(id)!;
    const choice = choices.get(id) ?? null;
    const partId = partOfSubject(q.subjectId);
    return { questionId: id, ...(partId ? { partId } : {}), subjectId: q.subjectId, topicId: q.topicId, choice, correct: choice === q.answerIndex };
  });
}

function reviewOf(answers: ScoredKruAnswer[], book: QuestionBook = kruQuestions): KruReviewItem[] {
  return answers.map((a) => {
    const q = book.get(a.questionId)!;
    return {
      questionId: a.questionId,
      choice: a.choice,
      answerIndex: q.answerIndex,
      explanation: q.explanation,
      ...(q.steps?.length ? { steps: q.steps } : {}),
      ...(q.calc?.length ? { calc: q.calc } : {}),
      ...(q.diagram ? { diagram: q.diagram } : {}),
      ...(q.refRule !== undefined ? { refRule: q.refRule } : {}),
      ...(q.trapNote !== undefined ? { trapNote: q.trapNote } : {}),
      correct: a.correct,
    };
  });
}

function summary(a: StoredAttempt): KruAttempt {
  const { questionIds: _q, questions: _k, info: _i, state: _s, answers: _a, pageEpoch: _p, savedEpoch: _e, savedSeq: _n, ...rest } = a;
  return rest;
}

function openResponse(a: StoredAttempt, set: KruSetInfo, resumed: boolean, book: QuestionBook, pageEpoch = a.pageEpoch): KruOpenAttemptResponse {
  return {
    status: 'open',
    attemptId: a.id,
    set,
    questions: a.questionIds.map((id) => publicQuestion(book.get(id)!)),
    startedAt: a.startedAt,
    limitSec: a.limitSec,
    deadline: a.limitSec === null ? null : a.startedAt + a.limitSec * 1000,
    state: a.state,
    pageEpoch,
    savedEpoch: a.savedEpoch,
    savedSeq: a.savedSeq,
    resumed,
    serverNow: Date.now(),
  };
}

function resultResponse(a: StoredAttempt, set: KruSetInfo, all: KruAttempt[], book: QuestionBook, activeCatalog: KruCatalog = catalog): KruResultResponse {
  const answers = a.answers ?? [];
  const topics = new Map<string, { correct: number; total: number }>();
  for (const x of answers) {
    const t = topics.get(x.topicId) ?? { correct: 0, total: 0 };
    t.total += 1;
    if (x.correct) t.correct += 1;
    topics.set(x.topicId, t);
  }
  const titleOf = (topicId: string) =>
    activeCatalog.parts.flatMap((p) => p.subjects.flatMap((s) => s.topics)).find((t) => t.id === topicId)?.title ?? topicId;
  const attempt = summary(a);
  const earlier = all.filter((x) => x.kind === a.kind && x.refId === a.refId && x.id !== a.id && x.finishedAt !== null && x.finishedAt <= (a.finishedAt ?? 0));
  return {
    status: 'finished',
    attempt,
    set,
    passPct: activeCatalog.passPct,
    passed: isPass(attempt, activeCatalog.passPct),
    byTopic: [...topics].map(([topicId, t]) => ({ topicId, title: titleOf(topicId), ...t, pct: t.total > 0 ? Math.round((t.correct / t.total) * 100) : 0 })),
    questions: a.questionIds.map((id) => publicQuestion(book.get(id)!)),
    review: reviewOf(answers, book),
    celebration: celebration(attempt, earlier, set, activeCatalog.passPct),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const earlySession = new WeakMap<Request, Promise<{ user: SessionUser; sessionId: string | null } | null>>();
const timing = new WeakMap<Request, { t0: number; last: number; marks: [string, number][] }>();
function mark(req: Request, name: string) {
  const t = timing.get(req);
  if (!t) return;
  const now = Date.now();
  t.marks.push([name, now - t.last]);
  t.last = now;
}

export function kruRoutes(deps: KruDeps) {
  const app = new Hono<AppEnv>();
  // Official dates and full-set times from the admin (cached 30 s per isolate).
  app.use('*', async (c, next) => {
    // Server-Timing: where the time of each request goes (settings, session, data), visible in the
    // browser's network panel. It only reports durations; it carries no user data.
    const t0 = Date.now();
    const marks: [string, number][] = [];
    timing.set(c.req.raw, { t0, last: t0, marks });
    // The session check starts at once, beside the settings read, so the two database trips run
    // side by side instead of one after the other. who() takes this answer (same fresh check).
    const checkSession = async (): Promise<{ user: SessionUser; sessionId: string | null } | null> => {
      if (deps.userSession) return deps.userSession(c, { fresh: true });
      const user = await deps.user(c, { fresh: true });
      return user ? { user, sessionId: null } : null;
    };
    const early = c.req.raw.headers.get('cookie') ? checkSession() : null;
    if (early) {
      early.catch(() => {});
      earlySession.set(c.req.raw, early);
    }
    await Promise.all([loadSettings(c.env.DB), early?.catch(() => null)]);
    mark(c.req.raw, 'settings+session');
    await next();
    marks.push(['total', Date.now() - t0]);
    c.res.headers.set('Server-Timing', marks.map(([n, d]) => `${n};dur=${d}`).join(', '));
  });

  /**
   * The user and their store, or a response to send instead. Always a fresh session check (no
   * cookie cache), reads included: ครูผู้ช่วย data holds birthdays, notebooks and calendars, which a
   * revoked session must not read, and some reads write (attempt open, plan anchor).
   */
  async function who(c: Parameters<KruDeps['user']>[0], opts: { needAccess?: boolean; withProviders?: boolean; withProfile?: boolean } = {}) {
    let user: SessionUser | null = null;
    let sessionId: string | null = null;
    const early = earlySession.get(c.req.raw);
    earlySession.delete(c.req.raw); // only the first check of a request is shared
    if (early) {
      const sess = await early;
      user = sess?.user ?? null;
      sessionId = sess?.sessionId ?? null;
    } else if (deps.userSession) {
      const sess = await deps.userSession(c, { fresh: true });
      user = sess?.user ?? null;
      sessionId = sess?.sessionId ?? null;
    } else {
      user = await deps.user(c, { fresh: true });
    }
    mark(c.req.raw, 'session');
    if (!user) {
      const evicted = deps.isSessionEvicted ? await deps.isSessionEvicted(c.env.DB, c.req.raw.headers) : false;
      return { error: Response.json({ error: evicted ? 'session_evicted' : 'unauthorized' }, { status: 401, headers: noStore }) };
    }
    if (user.isAnonymous) return { error: Response.json({ error: 'account_required' }, { status: 403, headers: noStore }) };
    // The learner the page was showing when it sent this (every write from the app says so): if
    // another tab signed in as someone else meanwhile, a draft (calendar mark, quiz answers, a test)
    // must not land in that other account.
    const expected = c.req.header('x-kru-user');
    if (expected && expected !== user.id) return { error: Response.json({ error: 'account_changed' }, { status: 409, headers: noStore }) };
    const store = storeFor(deps.progress(c.executionCtx as ExecutionContext), user.id);
    // The trial counts from joining ครูผู้ช่วย (the first profile save), not from when the account
    // was made: an older BeeReady account that joins now still gets the full trial.
    const now = Date.now();
    // The three D1 reads go out as ONE batch (one round trip, not three), beside the learner's store.
    const [stored, rows] = await Promise.all([
      opts.withProfile ? store.profileAndEnrolled() : store.enrolledAt().then((enrolledAt) => ({ enrolledAt, profile: undefined })),
      c.env.DB.batch([
        c.env.DB.prepare('SELECT MAX(expires_at) AS e FROM pass WHERE user_id = ? AND revoked_at IS NULL').bind(user.id),
        c.env.DB.prepare(`SELECT kind, expires_at FROM promo_claim WHERE user_id = ?`).bind(user.id),
        c.env.DB.prepare('SELECT plan, created_at, free_at FROM signup_plan WHERE user_id = ?').bind(user.id),
        // /me also lists the sign-in providers: one more statement in the same trip.
        ...(opts.withProviders ? [c.env.DB.prepare(PROVIDERS_SQL).bind(user.id)] : []),
      ]),
    ]);
    const enrolledAt = stored.enrolledAt;
    mark(c.req.raw, 'data');
    const rawPass = (rows[0]!.results[0] as { e: number | null } | undefined)?.e ?? null;
    const claim = (rows[1]!.results[0] as { kind: string; expires_at: number } | undefined) ?? null;
    const pickRow = rows[2]!.results[0] as { plan: SignupPick['plan']; created_at: number; free_at: number | null } | undefined;
    const pick: SignupPick | null = pickRow ? { plan: pickRow.plan, createdAt: pickRow.created_at, freeAt: pickRow.free_at } : null;
    // Lessons and practice need the profile first (register step 1): it starts the trial clock.
    if (opts.needAccess && enrolledAt === null) return { error: Response.json({ error: 'profile_required' }, { status: 403, headers: noStore }) };
    const validPass = rawPass && rawPass > now ? rawPass : null;
    const paid = validPass !== null;
    // An account that picked a free trial after first picking a paid package counts its trial from that choice.
    const trialStart = pick?.freeAt != null ? Math.max(enrolledAt ?? now, pick.freeAt) : (enrolledAt ?? now);
    const baseTrial = trialStatus(trialStart, now, paid, promoConfig(c.env).trialDays);
    const choosing = isChoosing(c.env, pick, paid);
    const promoActive = !paid && !choosing && claim?.kind === 'promo' && claim.expires_at > now;
    let trial: TrialStatus;
    if (choosing) {
      // Payment is open and a paid package was picked: no free days until it is paid or the free trial is chosen.
      trial = { ...baseTrial, state: 'expired', daysLeft: 0, hasAccess: false, passUntil: null, planSource: 'expired', choosingPlan: pick.plan };
    } else if (promoActive) {
      const promoLastDay = bangkokDay(claim.expires_at);
      const promoDaysLeft = Math.max(1, daysBetween(bangkokDay(now), promoLastDay) + 1);
      const longer = promoLastDay > baseTrial.lastDay;
      trial = {
        ...baseTrial,
        state: 'trial',
        hasAccess: true,
        daysLeft: longer ? promoDaysLeft : baseTrial.daysLeft,
        lastDay: longer ? promoLastDay : baseTrial.lastDay,
        passUntil: null,
        planSource: 'promo',
      };
    } else {
      const planSource = paid ? 'pass' : baseTrial.state === 'trial' ? 'trial' : 'expired';
      trial = { ...baseTrial, passUntil: validPass, planSource };
    }
    if (opts.needAccess && !trial.hasAccess) return { error: Response.json({ error: 'trial_ended' }, { status: 403, headers: noStore }) };
    const providers = opts.withProviders ? providersFrom((rows[3]?.results ?? []) as { provider_id: string }[]) : null;
    return { user, sessionId, enrolledAt, trial, store, providers, profile: stored.profile };
  }

  /** An unfinished test is practice too: it can't be opened, saved or sent once the trial ended. */
  const trialEnded = (w: { trial: { hasAccess: boolean } }) =>
    w.trial.hasAccess ? null : Response.json({ error: 'trial_ended' }, { status: 403, headers: noStore });
  // ภาค ข is for paid plans only, not the free trial or the launch promo (L, 2026-12-25): its
  // lessons, sets, flashcards and mistake practice answer 403 paid_only to an account without a pass.
  const paidOnlyPart = (w: { trial: { state: string } }, partId: string | undefined) =>
    partId && PAID_ONLY_PARTS.has(partId) && w.trial.state !== 'paid' ? Response.json({ error: 'paid_only' }, { status: 403, headers: noStore }) : null;
  const opensPart = (w: { trial: { state: string } }, partId: string | undefined) => !partId || !PAID_ONLY_PARTS.has(partId) || w.trial.state === 'paid';

  app.get('/me', async (c) => {
    // Everything /me needs comes in the one trip who() already makes (database batch + the store).
    const w = await who(c, { withProviders: true, withProfile: true });
    if ('error' in w) return w.error;
    const profile = w.profile ?? null;
    const providers = w.providers ?? [];
    const isPlaceholder = /\.invalid$/.test(w.user.email);
    const body: KruMeResponse = {
      user: {
        id: w.user.id,
        name: w.user.name,
        email: isPlaceholder ? null : w.user.email,
        createdAt: createdMs(w.user),
        provider: providers[0] ?? null,
        providers,
      },
      trial: w.trial,
      passUntil: w.trial.passUntil ?? null,
      passPlan: w.trial.passUntil
        ? ((await c.env.DB.prepare("SELECT plan FROM pass WHERE user_id = ? AND revoked_at IS NULL AND plan != 'grant' ORDER BY expires_at DESC LIMIT 1").bind(w.user.id).first<{ plan: 'month' | 'year' }>())?.plan ?? null)
        : null,
      planSource: w.trial.planSource,
      profile,
    };
    return c.json(body, 200, noStore);
  });

  app.get('/sessions', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const sessions = deps.listSessions ? await deps.listSessions(c.env.DB, w.user.id, w.sessionId ?? '') : [];
    const body: KruSessionsResponse = { maxDevices: maxDevices(), sessions };
    return c.json(body, 200, noStore);
  });

  app.delete('/sessions/:id', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    if (!deps.revokeSession) return c.json({ error: 'not_found' }, 404, noStore);
    const ok = await deps.revokeSession(c.env.DB, w.user.id, c.req.param('id'));
    return ok ? c.body(null, 204, noStore) : c.json({ error: 'not_found' }, 404, noStore);
  });

  // Live check while typing a username (register step 1, before the account exists): public,
  // limited per client IP. Usernames are public names, so saying one is taken reveals nothing private.
  app.get('/username', async (c) => {
    const { success } = await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `uname:${c.req.header('cf-connecting-ip') ?? 'local'}` });
    if (!success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const handle = normalizeUsername(c.req.query('u'));
    const bad = usernameError(handle);
    if (bad) return c.json({ username: handle, available: false, error: bad }, 200, noStore);
    const row = await c.env.DB.prepare('SELECT user_id FROM kru_username WHERE handle = ?1').bind(handle).first<{ user_id: string }>();
    return c.json({ username: handle, available: !row }, 200, noStore);
  });

  // Where this account came from (?ref= and UTM tags kept by the page), saved once.
  app.post('/source', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await rateLimited(c, w.user.id);
    if (limited) return limited;
    const body = await readJson<SourceInput>(c.req.raw);
    if (!body || typeof body !== 'object') return c.json({ error: 'invalid_request' }, 400, noStore);
    const saved = await saveSource(c.env.DB, w.user.id, body);
    return c.json({ saved }, 200, noStore);
  });

  app.put('/profile', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const body = await readJson<{ expectUserId?: unknown; partial?: unknown; ifAbsent?: unknown } & Record<string, unknown>>(c.req.raw);
    // The account the form was filled for: if another tab signed in as someone else meanwhile,
    // saving would write this learner's details (birthday, notebook) into the other account.
    if (typeof body?.expectUserId !== 'string') return c.json({ error: 'invalid_request' }, 400, noStore);
    if (body.expectUserId !== w.user.id) return c.json({ error: 'account_changed' }, 409, noStore);
    // A username is claimed first (unique across learners), then saved in the profile.
    if (body.username !== undefined && body.username !== '') {
      const handle = normalizeUsername(body.username);
      const bad = usernameError(handle);
      if (bad) return c.json({ error: 'invalid_profile', fields: { username: bad } }, 400, noStore);
      const stored = await w.store.getProfile();
      // ifAbsent with a profile already there: nothing is saved, so nothing is claimed.
      const keeps = body.ifAbsent === true && stored !== null;
      if (!keeps && stored?.username !== handle && !(await claimUsername(c.env.DB, w.user.id, handle))) return c.json(USERNAME_TAKEN, 409, noStore);
      body.username = handle;
    }
    // partial: only the fields sent change (the profile page saves one editor at a time), on top of
    // the stored profile, so a save from another tab's older copy can't put back other fields.
    // Read, merge, check and write happen in one transaction (patchProfile), so two partial saves
    // at the same time both keep their fields.
    if (body.partial === true) {
      const patch = Object.fromEntries(PROFILE_KEYS.filter((k) => k in body).map((k) => [k, body[k]]));
      const r = await w.store.patchProfile({ patch, now: Date.now(), today: bangkokDay(Date.now()) });
      if (!r.ok) return c.json({ error: 'invalid_profile', fields: r.errors }, 400, noStore);
      return c.json({ profile: r.profile }, 200, noStore);
    }
    const parsed = parseKruProfile(body, bangkokDay(Date.now()));
    if (!parsed.ok) return c.json({ error: 'invalid_profile', fields: parsed.errors }, 400, noStore);
    // ifAbsent: create only (register step 1); an existing profile is kept and sent back.
    const profile: KruProfile = await w.store.putProfile({ profile: parsed.profile, now: Date.now(), today: bangkokDay(Date.now()), ifAbsent: body.ifAbsent === true });
    return c.json({ profile }, 200, noStore);
  });

  // ---- notifications (notices.ts) -----------------------------------------------------------------

  app.get('/notices', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const body: KruNoticesResponse = await listNotices(c.env.DB, w.user.id);
    return c.json(body, 200, noStore);
  });

  app.post('/notices/read', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const body = await readJson<{ ids?: unknown }>(c.req.raw);
    const ids = Array.isArray(body?.ids) ? body.ids.filter((x): x is string => typeof x === 'string' && x.length < 80) : null;
    await markRead(c.env.DB, w.user.id, ids);
    return c.body(null, 204, noStore);
  });

  /** Settings, and which channels this learner can get at all (LINE sign-in, a real email). */
  async function noticeSettings(env: Env, userId: string) {
    const [{ prefs, saved }, line, mail] = await Promise.all([
      loadPrefs(env.DB, userId),
      env.DB.prepare(`SELECT 1 AS x FROM account WHERE user_id = ? AND provider_id = 'line' LIMIT 1`).bind(userId).first('x'),
      env.DB.prepare(`SELECT email FROM user WHERE id = ?`).bind(userId).first<string>('email'),
    ]);
    // The page shows the defaults switched on: opening it once keeps them, so the reminder it shows really comes.
    if (!saved) await savePrefs(env.DB, userId, prefs);
    // LINE shows only once the OA is connected (LINE_MESSAGING_TOKEN), so no switch does nothing.
    return { prefs, has: { line: !!line && !!env.LINE_MESSAGING_TOKEN, email: !!mail && !PLACEHOLDER_EMAIL.test(mail) } };
  }

  app.get('/notices/prefs', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    return c.json(await noticeSettings(c.env, w.user.id), 200, noStore);
  });

  app.put('/notices/prefs', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const current = (await loadPrefs(c.env.DB, w.user.id)).prefs;
    const sent = await readJson<Record<string, unknown>>(c.req.raw);
    const parsed = parseNoticePrefs(sent, current);
    if (!parsed.ok) return c.json({ error: 'invalid_prefs', field: parsed.field }, 400, noStore);
    // Only the switches this request names are written, merged in the database, so quick taps on
    // several switches (separate requests at once) all stay.
    const patch: Record<string, unknown> = {};
    for (const k of Object.keys(parsed.prefs) as (keyof typeof parsed.prefs)[]) if (sent && k in sent) patch[k] = parsed.prefs[k];
    await patchPrefs(c.env.DB, w.user.id, parsed.prefs, patch as Partial<typeof parsed.prefs>);
    return c.json(await noticeSettings(c.env, w.user.id), 200, noStore);
  });

  app.post('/notices/push', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const body = await readJson<{ token?: unknown; platform?: unknown }>(c.req.raw);
    if (!validPushToken(body?.token)) return c.json({ error: 'invalid_token' }, 400, noStore);
    await savePushToken(c.env.DB, w.user.id, body.token, typeof body.platform === 'string' ? body.platform : 'ios');
    return c.body(null, 204, noStore);
  });

  app.delete('/notices/push', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const body = await readJson<{ token?: unknown }>(c.req.raw);
    if (validPushToken(body?.token)) await deletePushToken(c.env.DB, w.user.id, body.token);
    return c.body(null, 204, noStore);
  });

  // ---- calendar ---------------------------------------------------------------------------------

  app.get('/calendar', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const today = bangkokDay(Date.now());
    const dates = activeOfficialDates();
    const official = officialMarks(dates);
    const exam = examCountdown(official, today);
    const [user, start] = await Promise.all([w.store.listMarks(), w.store.planStart(today)]);
    const plan = exam ? suggestPlan(catalog, ['a'], start, exam.day) : [];
    const marks: CalendarMark[] = [...official, ...plan, ...user];
    const body: KruCalendarResponse = {
      today,
      marks,
      countdown: examCountdown([...official, ...user], today),
      officialConfirmed: dates.every((d) => d.confirmed),
    };
    return c.json(body, 200, noStore);
  });

  app.post('/calendar', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const body = await readJson<{ clientId?: unknown }>(c.req.raw);
    const resolved = await resolveKruCatalog(c.env);
    const parsed = parseMarkInput(body, resolved.catalog);
    if (!parsed.ok) return c.json({ error: 'invalid_mark', fields: parsed.errors }, 400, noStore);
    // The popup's own id for this new mark, the same on a retry: stored once (see addMark).
    const id = typeof body?.clientId === 'string' && UUID.test(body.clientId) ? body.clientId.toLowerCase() : crypto.randomUUID();
    const mark = await w.store.addMark({ id, mark: parsed.mark, now: Date.now() });
    if (mark === 'too_many') return c.json({ error: 'too_many_marks' }, 409, noStore);
    return c.json({ mark }, 201, noStore);
  });

  app.put('/calendar/:id', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const resolved = await resolveKruCatalog(c.env);
    const parsed = parseMarkInput(await readJson(c.req.raw), resolved.catalog);
    if (!parsed.ok) return c.json({ error: 'invalid_mark', fields: parsed.errors }, 400, noStore);
    const mark = await w.store.updateMark({ id: c.req.param('id'), mark: parsed.mark });
    return mark ? c.json({ mark }, 200, noStore) : c.json({ error: 'not_found' }, 404, noStore);
  });

  app.delete('/calendar/:id', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    return (await w.store.deleteMark(c.req.param('id'))) ? c.body(null, 204, noStore) : c.json({ error: 'not_found' }, 404, noStore);
  });

  // ---- catalog & flashcards (R2-backed with bundled fallback) -----------------------------------

  app.get('/catalog', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const resolved = await resolveKruCatalog(c.env);
    const body: KruCatalogResponse = {
      catalog: resolved.catalog,
      source: resolved.source,
      ...(resolved.version !== undefined ? { version: resolved.version } : {}),
      ...(resolved.updatedAt !== undefined ? { updatedAt: resolved.updatedAt } : {}),
      ...(resolved.totalQuestions !== undefined ? { totalQuestions: resolved.totalQuestions } : {}),
      ...(resolved.flashcardCount !== undefined ? { flashcardCount: resolved.flashcardCount } : {}),
      ...(resolved.lessonCount !== undefined ? { lessonCount: resolved.lessonCount } : {}),
    };
    return c.json(body, 200, noStore);
  });

  app.get('/flashcards', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    const partRaw = c.req.query('part')?.trim() || undefined;
    if (partRaw && !catalog.parts.some((p) => p.id === partRaw)) return c.json({ error: 'not_found' }, 404, noStore);
    const lockedPart = paidOnlyPart(w, partRaw);
    if (lockedPart) return lockedPart;
    const limitRaw = c.req.query('limit');
    const offsetRaw = c.req.query('offset');
    const limit = limitRaw !== undefined && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : undefined;
    const offset = offsetRaw !== undefined && Number.isFinite(Number(offsetRaw)) ? Number(offsetRaw) : undefined;
    const resolved = await resolveFlashcards(c.env, {
      part: partRaw as KruPartId | undefined,
      subjectId: (c.req.query('subjectId') ?? c.req.query('subject'))?.trim() || undefined,
      topicId: (c.req.query('topicId') ?? c.req.query('topic'))?.trim() || undefined,
      categoryId: c.req.query('categoryId')?.trim() || undefined,
      majorId: c.req.query('majorId')?.trim() || undefined,
      limit,
      offset,
    });
    const body: KruFlashcardsResponse = {
      source: resolved.source,
      ...(resolved.version !== undefined ? { version: resolved.version } : {}),
      ...(resolved.updatedAt !== undefined ? { updatedAt: resolved.updatedAt } : {}),
      total: resolved.total,
      cards: resolved.cards,
    };
    if (!partRaw && body.cards.some((card) => !opensPart(w, partOfSubject(card.subjectId)))) {
      body.cards = body.cards.filter((card) => opensPart(w, partOfSubject(card.subjectId)));
      body.total = Math.min(body.total, body.cards.length);
    }
    return c.json(body, 200, noStore);
  });

  // ---- lessons ----------------------------------------------------------------------------------

  app.get('/lessons', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const [attempts, resolved] = await Promise.all([w.store.listAttempts(), resolveKruCatalog(c.env)]);
    const understanding: KruLessonsResponse['understanding'] = {};
    for (const l of resolved.catalog.lessons) {
      understanding[l.id] = lessonUnderstanding(
        attempts.filter((a) => a.kind === 'quiz' && a.refId === l.id && a.finishedAt !== null).map((a) => ({ finishedAt: a.finishedAt!, correct: a.correct, total: a.total })),
      );
    }
    return c.json({ understanding } satisfies KruLessonsResponse, 200, noStore);
  });

  app.get('/lessons/:id', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    const content = await resolveLessonContent(c.env, c.req.param('id'));
    if (!content) return c.json({ error: 'not_found' }, 404, noStore);
    const lockedLesson = paidOnlyPart(w, content.info.partId);
    if (lockedLesson) return lockedLesson;
    const [resolvedQuiz, seen, attempts] = await Promise.all([
      resolveLessonQuiz(c.env, content.info, content.doc.quiz),
      w.store.getReading(content.info.id),
      w.store.listAttempts(),
    ]);
    if (!resolvedQuiz) return c.json({ error: 'not_found' }, 404, noStore);
    // Counts readers per lesson for the admin table; never blocks the page.
    c.executionCtx.waitUntil(
      c.env.DB.prepare(
        `INSERT INTO lesson_read (lesson_id, user_id, read_at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?2)
         ON CONFLICT (lesson_id, user_id) DO UPDATE SET read_at = excluded.read_at`,
      )
        .bind(content.info.id, w.user.id, Date.now())
        .run()
        .catch(() => undefined),
    );
    const body: KruLessonResponse = {
      info: content.info,
      doc: content.doc,
      quiz: resolvedQuiz.questions.map(publicQuestion),
      quizRev: revisionOf(resolvedQuiz.questions),
      seen,
      understanding: lessonUnderstanding(
        attempts.filter((a) => a.kind === 'quiz' && a.refId === content.info.id && a.finishedAt !== null).map((a) => ({ finishedAt: a.finishedAt!, correct: a.correct, total: a.total })),
      ),
    };
    return c.json(body, 200, noStore);
  });

  // ---- print (A4 lesson pages, see packages/shared/src/kru/print.ts) --------------------------

  /** The lesson's doc with its quiz answers, for the printed เฉลย pages. */
  const printLesson = async (env: Env, id: string): Promise<PrintLesson | null> => {
    const content = await resolveLessonContent(env, id);
    if (!content) return null;
    const resolvedQuiz = await resolveLessonQuiz(env, content.info, content.doc.quiz);
    if (!resolvedQuiz) return null;
    return {
      doc: content.doc,
      questions: resolvedQuiz.questions.map((q) => ({
        id: q.id,
        prompt: q.prompt,
        choices: q.choices,
        answerIndex: q.answerIndex,
        explanation: q.explanation,
      })),
    };
  };
  const printName = async (w: { user: { name?: string | null }; store: { getProfile(): Promise<{ fullName?: string; nickname?: string } | null> } }) => {
    const p = await w.store.getProfile();
    return (p?.fullName?.trim() || p?.nickname?.trim() || w.user.name?.trim() || '').slice(0, 80);
  };

  app.get('/lessons/:id/print', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    // Lesson PDF export is for paid plans only (L, 2026-12-20); free-trial learners see the button greyed out.
    if (w.trial.state !== 'paid') return c.json({ error: 'paid_only' }, 403, noStore);
    const lesson = await printLesson(c.env, c.req.param('id'));
    if (!lesson) return c.json({ error: 'not_found' }, 404, noStore);
    return c.json({ lessons: [lesson], userName: await printName(w) } satisfies KruPrintResponse, 200, noStore);
  });

  // The whole set in one file is for paid plans only (L, 2026-12-15); single lessons too (2026-12-20).
  // Filter by optional ?part=a|b|c and ?majorId=major-XX (defaulting to the learner's profile majorId)
  // so printing stays fast and within Worker memory limits even with all 14 majors in R2.
  app.get('/print/all', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    if (w.trial.state !== 'paid') return c.json({ error: 'paid_only' }, 403, noStore);
    const partParam = c.req.query('part')?.trim() || undefined;
    if (partParam && !catalog.parts.some((p) => p.id === partParam)) return c.json({ error: 'not_found' }, 404, noStore);
    const majorParam = c.req.query('majorId')?.trim() || undefined;
    const [resolved, profile] = await Promise.all([resolveKruCatalog(c.env), w.store.getProfile()]);
    const activeMajorId = majorParam && isKruMajorId(majorParam) ? majorParam : (profile?.majorId ?? undefined);
    const ordered = resolved.catalog.lessons
      .filter((l) => l.ready)
      .filter((l) => !partParam || l.partId === partParam)
      .filter((l) => !l.majorId || (activeMajorId ? l.majorId === activeMajorId : false))
      .sort((a, b) => (a.partId === b.partId ? a.order - b.order : a.partId < b.partId ? -1 : 1));
    const lessons: PrintLesson[] = [];
    for (let i = 0; i < ordered.length; i += 4) {
      const batch = await Promise.all(ordered.slice(i, i + 4).map((l) => printLesson(c.env, l.id)));
      for (const item of batch) if (item) lessons.push(item);
    }
    const userName = (profile?.fullName?.trim() || profile?.nickname?.trim() || w.user.name?.trim() || '').slice(0, 80);
    return c.json({ lessons, userName } satisfies KruPrintResponse, 200, noStore);
  });

  app.put('/lessons/:id/reading', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const content = await resolveLessonContent(c.env, c.req.param('id'));
    if (!content) return c.json({ error: 'not_found' }, 404, noStore);
    const body = await readJson<{ seen?: unknown; expectUserId?: unknown }>(c.req.raw);
    // Reading queued in a tab for one learner must not land in another account signed in meanwhile.
    if (typeof body?.expectUserId === 'string' && body.expectUserId !== w.user.id) return c.json({ error: 'account_changed' }, 409, noStore);
    const valid = new Set([...content.doc.sections.map((s) => s.id), 'quiz']);
    const seenIn = Array.isArray(body?.seen) ? body.seen.filter((s): s is string => typeof s === 'string' && valid.has(s)) : null;
    if (!seenIn) return c.json({ error: 'invalid_request' }, 400, noStore);
    const seen = await w.store.addReading({ lessonId: content.info.id, seen: seenIn, now: Date.now() });
    return c.json({ seen }, 200, noStore);
  });

  app.post('/lessons/:id/quiz', async (c) => {
    // Signed in is enough to replay a check already recorded (its answer may have been lost, and the
    // trial may have ended since); a new check needs access (below).
    const signedIn = await who(c);
    if ('error' in signedIn) return signedIn.error;
    const limited = await rateLimited(c, signedIn.user.id);
    if (limited) return limited;
    const body = await readJson<{ answers?: unknown; submissionId?: unknown; quizRev?: unknown }>(c.req.raw);
    // The page's own id for this check, the same on a retry (see recordQuiz); older pages send none.
    const sub = typeof body?.submissionId === 'string' && UUID.test(body.submissionId) ? body.submissionId : null;
    // A retry of a check already recorded: its result as stored, even if the quiz changed since.
    const before = sub ? await signedIn.store.getAttempt(sub) : null;
    if (before && before.kind === 'quiz' && before.refId === c.req.param('id') && before.finishedAt !== null && before.answers) {
      return c.json({ correct: before.correct, total: before.total, pct: before.pct ?? 0, review: reviewOf(before.answers, await bookOf(c.env, before)) } satisfies KruQuizResponse, 200, noStore);
    }
    if (signedIn.enrolledAt === null) return c.json({ error: 'profile_required' }, 403, noStore);
    const ended = trialEnded(signedIn);
    if (ended) return ended;
    const w = signedIn;
    const content = await resolveLessonContent(c.env, c.req.param('id'));
    if (!content) return c.json({ error: 'not_found' }, 404, noStore);
    const lockedQuiz = paidOnlyPart(w, content.info.partId);
    if (lockedQuiz) return lockedQuiz;
    const resolvedQuiz = await resolveLessonQuiz(c.env, content.info, content.doc.quiz);
    if (!resolvedQuiz) return c.json({ error: 'not_found' }, 404, noStore);
    // Answers given to an earlier version of the quiz (the page was open across an update) would be
    // scored against questions the learner never saw: refused, the page reloads the lesson. A check
    // with no revision at all (a page from before revisions) can't show which version it answered,
    // so it is refused the same way.
    const rev = revisionOf(resolvedQuiz.questions);
    if (body?.quizRev !== rev) return c.json({ error: 'quiz_changed' }, 409, noStore);
    const scored = scoreFor(content.doc.quiz, body?.answers, resolvedQuiz.book);
    if (!scored) return c.json({ error: 'invalid_answers' }, 400, noStore);
    const correct = scored.filter((a) => a.correct).length;
    const pct = scored.length > 0 ? Math.round((correct / scored.length) * 100) : 0;
    const done = await w.store.recordQuiz({
      id: sub ?? crypto.randomUUID(),
      refId: content.info.id,
      partId: content.info.partId,
      questionIds: content.doc.quiz,
      questions: resolvedQuiz.questions,
      answers: scored,
      now: Date.now(),
      pct,
    });
    if (!done) return c.json({ error: 'invalid_request' }, 400, noStore);
    const kept = done.answers ?? scored;
    const res: KruQuizResponse = { correct: done.correct, total: done.total, pct: done.pct ?? pct, review: reviewOf(kept, await bookOf(c.env, done)) };
    return c.json(res, 200, noStore);
  });

  // ---- practice sets ----------------------------------------------------------------------------

  app.get('/sets', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const partRaw = c.req.query('part')?.trim() || undefined;
    if (partRaw && !catalog.parts.some((p) => p.id === partRaw)) return c.json({ error: 'not_found' }, 404, noStore);
    const res = await listKruSets(c.env, {
      partId: partRaw as KruPartId | undefined,
      subjectId: (c.req.query('subjectId') ?? c.req.query('subject'))?.trim() || undefined,
      majorId: c.req.query('majorId')?.trim() || undefined,
    });
    return c.json(res, 200, noStore);
  });

  app.get('/sets/:id', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    const content = await resolveSetContent(c.env, c.req.param('id'));
    if (!content) return c.json({ error: 'not_found' }, 404, noStore);
    const lockedSet = paidOnlyPart(w, content.info.partId);
    if (lockedSet) return lockedSet;
    return c.json(
      {
        set: content.info,
        questions: content.questions.map(publicQuestion),
        source: content.source,
      },
      200,
      noStore,
    );
  });

  // The set as a printed question paper and answer sheet: same access as the set, and paid plans
  // only, like the lesson print. Only public question fields: the answers are never in a print.
  app.get('/sets/:id/print', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    if (w.trial.state !== 'paid') return c.json({ error: 'paid_only' }, 403, noStore);
    const limited = await rateLimited(c, w.user.id);
    if (limited) return limited;
    const content = await resolveSetContent(c.env, c.req.param('id'));
    if (!content) return c.json({ error: 'not_found' }, 404, noStore);
    const questions = content.questions.map(publicQuestion);
    const { id, kind, title, partId } = content.info;
    return c.json(
      {
        set: { id, kind, title, partTitle: kruPart(catalog, partId)?.title ?? '', questions, sections: printSections(questions, (s) => kruSubject(catalog, s)?.shortTitle) },
        userName: await printName(w),
      } satisfies KruSetPrintResponse,
      200,
      noStore,
    );
  });

  app.post('/sets/:id/start', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    const limited = await rateLimited(c, w.user.id);
    if (limited) return limited;
    const content = await resolveSetContent(c.env, c.req.param('id'));
    if (!content) return c.json({ error: 'not_found' }, 404, noStore);
    const lockedStart = paidOnlyPart(w, content.info.partId);
    if (lockedStart) return lockedStart;
    // discardId: "เริ่มใหม่" over the unfinished attempt the learner saw (only that one is dropped).
    // No body means the defaults; a body that is not JSON (or too large) is refused, not guessed.
    const body = await readJson<{ timerOn?: unknown; minutes?: unknown; discardId?: unknown }>(c.req.raw, {});
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid_request' }, 400, noStore);
    const minutes = typeof body.minutes === 'number' ? body.minutes : null;
    const questionIds = content.questions.map((q) => q.id);
    const { attempt, resumed } = await w.store.startSet({
      id: crypto.randomUUID(),
      refId: content.info.id,
      partId: content.info.partId,
      questionIds,
      questions: content.questions,
      // A full set also keeps each subject's marks, so a later catalog change can't rescore it.
      info: content.info.kind === 'full' ? { ...content.info, subjectMarks: subjectMarksOf(content.info.partId) } : content.info,
      limitSec: timeLimitSec(content.info, { timerOn: body.timerOn !== false, minutes }),
      now: Date.now(),
      discardId: typeof body.discardId === 'string' ? body.discardId : null,
    });
    const book = await bookOf(c.env, attempt);
    return c.json(openResponse(attempt, content.info, resumed, book), resumed ? 200 : 201, noStore);
  });

  // ---- บันทึกไว้ (saved lessons and questions, L 2026-12-20) ------------------------------------------

  app.get('/saved', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const [items, resolved] = await Promise.all([w.store.listSaved(), resolveKruCatalog(c.env)]);
    const lessonsById = new Map(resolved.catalog.lessons.map((l) => [l.id, l]));
    const lessons: KruSavedResponse['lessons'] = [];
    for (const r of items) {
      const l = r.kind === 'lesson' ? lessonsById.get(r.id) : undefined;
      if (l) lessons.push({ lessonId: l.id, title: l.title, partId: l.partId, subjectId: l.subjectId, savedAt: r.savedAt });
    }
    const qs = items.filter((r) => r.kind === 'question');
    const book = await findKruQuestions(c.env, qs.map((r) => ({ id: r.id, partId: r.partId as KruPartId, subjectId: r.subjectId })));
    const questions: KruSavedResponse['questions'] = [];
    for (const r of qs) {
      const q = book.get(r.id);
      if (!q) continue;
      const [review] = reviewOf([{ questionId: r.id, subjectId: r.subjectId, topicId: q.topicId, choice: null, correct: true }], new Map([[r.id, q]]));
      questions.push({ questionId: r.id, partId: r.partId as KruPartId, subjectId: r.subjectId, savedAt: r.savedAt, question: publicQuestion(q), review: review! });
    }
    return c.json({ lessons, questions } satisfies KruSavedResponse, 200, noStore);
  });

  app.put('/saved', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const body = await readJson<Partial<KruSaveRequest>>(c.req.raw);
    if (!body || (body.kind !== 'lesson' && body.kind !== 'question') || typeof body.id !== 'string' || typeof body.saved !== 'boolean') return c.json({ error: 'invalid_request' }, 400, noStore);
    let partId: string;
    let subjectId: string;
    if (body.kind === 'lesson') {
      const l = (await resolveKruCatalog(c.env)).catalog.lessons.find((x) => x.id === body.id);
      if (!l) return c.json({ error: 'not_found' }, 404, noStore);
      partId = l.partId;
      subjectId = l.subjectId;
    } else {
      // The part comes from the subject (a question names its subject); a given partId must agree.
      const part = typeof body.subjectId === 'string' ? partOfSubject(body.subjectId) : undefined;
      if (!part || (body.partId !== undefined && body.partId !== part)) return c.json({ error: 'invalid_request' }, 400, noStore);
      if (body.saved && !(await findKruQuestions(c.env, [{ id: body.id, partId: part, subjectId: body.subjectId! }])).get(body.id)) return c.json({ error: 'not_found' }, 404, noStore);
      partId = part;
      subjectId = body.subjectId!;
    }
    const r = await w.store.setSaved({ kind: body.kind, id: body.id, partId, subjectId, saved: body.saved, now: Date.now() });
    if (r === 'full') return c.json({ error: 'saved_full' }, 409, noStore);
    if (r === 'not_answered') return c.json({ error: 'not_answered' }, 403, noStore);
    return c.json({ saved: body.saved }, 200, noStore);
  });

  // ---- mistake notebook -------------------------------------------------------------------------

  app.get('/mistakes', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const partParam = c.req.query('part')?.trim() || undefined;
    const subjectParam = c.req.query('subject')?.trim() || undefined;
    if (partParam && !catalog.parts.some((p) => p.id === partParam)) return c.json({ error: 'not_found' }, 404, noStore);
    const all = await w.store.listMistakes();
    const byPart: Record<KruPartId, number> = { a: 0, b: 0, c: 0 };
    const bySubject: Record<string, number> = {};
    for (const m of all) {
      if (m.partId in byPart) byPart[m.partId] += 1;
      bySubject[m.subjectId] = (bySubject[m.subjectId] ?? 0) + 1;
    }
    const filtered = all.filter((m) => (!partParam || m.partId === partParam) && (!subjectParam || m.subjectId === subjectParam));
    const questionMap = await findKruQuestions(
      c.env,
      filtered.map((m) => ({ id: m.questionId, partId: m.partId, subjectId: m.subjectId })),
    );
    const items: KruMistakeItem[] = filtered.map((m) => {
      const q = questionMap.get(m.questionId);
      return {
        questionId: m.questionId,
        partId: m.partId,
        subjectId: m.subjectId,
        topicId: m.topicId,
        wrongCount: m.wrongCount,
        updatedAt: m.updatedAt,
        ...(q ? { prompt: q.prompt, ...(w.trial.hasAccess && opensPart(w, m.partId) ? { ...(q.passage ? { passage: q.passage } : {}), choices: q.choices } : {}) } : {}),
      };
    });
    const body: KruMistakesResponse = { total: all.length, byPart, bySubject, items };
    return c.json(body, 200, noStore);
  });

  app.post('/mistakes/start', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    const limited = await rateLimited(c, w.user.id);
    if (limited) return limited;
    const body = await readJson<KruStartMistakesRequest>(c.req.raw, {});
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid_request' }, 400, noStore);
    const partId = body.partId;
    if (partId !== undefined && !catalog.parts.some((p) => p.id === partId)) return c.json({ error: 'invalid_request' }, 400, noStore);
    const lockedMistakes = paidOnlyPart(w, partId);
    if (lockedMistakes) return lockedMistakes;
    const subjectId = body.subjectId;
    if (subjectId !== undefined && (typeof subjectId !== 'string' || !subjectId)) return c.json({ error: 'invalid_request' }, 400, noStore);
    const only = body.questionId;
    if (only !== undefined && (typeof only !== 'string' || !only)) return c.json({ error: 'invalid_request' }, 400, noStore);
    const limit = typeof body.limit === 'number' && Number.isFinite(body.limit) ? Math.max(1, Math.min(50, Math.floor(body.limit))) : 20;
    const mistakes = (await w.store.listMistakes({ partId, subjectId })).filter((m) => (only === undefined || m.questionId === only) && opensPart(w, m.partId));
    const questionMap = await findKruQuestions(
      c.env,
      mistakes.map((m) => ({ id: m.questionId, partId: m.partId, subjectId: m.subjectId })),
    );
    const pickedQuestions: KeyedQuestion[] = [];
    for (const m of mistakes) {
      const q = questionMap.get(m.questionId);
      if (!q) continue;
      pickedQuestions.push(q);
      if (pickedQuestions.length >= limit) break;
    }
    if (pickedQuestions.length === 0) return c.json({ error: 'no_mistakes' }, 404, noStore);
    const questionIds = pickedQuestions.map((q) => q.id);
    const scope = only === undefined ? `${partId ?? 'all'}:${subjectId ?? 'all'}` : `one:${only}`;
    const refId = `mistakes:${scope}`;
    const firstQ = pickedQuestions[0]!;
    const info: KruSetInfo = {
      id: refId,
      partId: partId ?? partOfSubject(firstQ.subjectId) ?? 'a',
      kind: 'subject',
      ...(subjectId ? { subjectId } : {}),
      number: 1,
      title: 'ทบทวนข้อที่ผิด',
      questionCount: questionIds.length,
      topicIds: [...new Set(pickedQuestions.map((q) => q.topicId))],
    };
    const { attempt, resumed } = await w.store.startSet({
      id: crypto.randomUUID(),
      kind: 'mistakes',
      refId,
      partId: info.partId,
      questionIds,
      questions: pickedQuestions,
      info,
      limitSec: null,
      now: Date.now(),
    });
    const book = await bookOf(c.env, attempt);
    return c.json(openResponse(attempt, (await setInfoOf(c.env, attempt)) ?? info, resumed, book), resumed ? 200 : 201, noStore);
  });

  // ---- daily plan -------------------------------------------------------------------------------

  app.get('/daily', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const today = bangkokDay(Date.now());
    const target = activeLearning().dailyPlanSize;
    const [stats, open, resolved] = await Promise.all([
      w.store.dailyStats({ today, since: Date.parse(`${today}T00:00:00+07:00`) }),
      w.store.openAttempt({ kind: 'daily', refId: `daily:${today}` }),
      resolveKruCatalog(c.env),
    ]);
    const byPart = stats.todayByPart ?? {};
    const streakInfo = computeStreak(stats.activeDays, today);
    const poolSize = resolved.totalQuestions ? Math.max(kruQuestions.size, resolved.totalQuestions) : kruQuestions.size;
    const body: KruDailyPlanResponse = {
      day: today,
      target,
      doneToday: stats.doneToday,
      today: byPart,
      completed: stats.doneToday >= target,
      streak: streakInfo.current,
      longestStreak: streakInfo.longest,
      openAttemptId: open?.id ?? null,
      questionCount: open ? open.questionIds.length : Math.min(target, poolSize),
    };
    return c.json(body, 200, noStore);
  });

  app.post('/daily/start', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    const limited = await rateLimited(c, w.user.id);
    if (limited) return limited;
    const now = Date.now();
    const today = bangkokDay(now);
    const refId = `daily:${today}`;
    const target = activeLearning().dailyPlanSize;
    const [answers, profile] = await Promise.all([w.store.answers({ since: 0 }), w.store.getProfile()]);
    const pickedQuestions = await pickDailyQuestions(c.env, target, answers, today, now, profile?.majorId);
    if (pickedQuestions.length === 0) return c.json({ error: 'no_daily_questions' }, 404, noStore);
    const questionIds = pickedQuestions.map((q) => q.id);
    const firstQ = pickedQuestions[0]!;
    const info: KruSetInfo = {
      id: refId,
      partId: partOfSubject(firstQ.subjectId) ?? 'a',
      kind: 'subject',
      number: 1,
      title: 'แผนฝึกประจำวัน',
      questionCount: questionIds.length,
      topicIds: [...new Set(pickedQuestions.map((q) => q.topicId))],
    };
    const { attempt, resumed } = await w.store.startSet({
      id: crypto.randomUUID(),
      kind: 'daily',
      refId,
      partId: info.partId,
      questionIds,
      questions: pickedQuestions,
      info,
      limitSec: null,
      now,
    });
    const book = await bookOf(c.env, attempt);
    return c.json(openResponse(attempt, (await setInfoOf(c.env, attempt)) ?? info, resumed, book), resumed ? 200 : 201, noStore);
  });

  // A read: the results of a finished attempt. An unfinished one is opened with POST .../open (it
  // changes which page runs it), so this answers 409 open_required for it and changes nothing.
  app.get('/attempts/:id', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const a = await w.store.getAttempt(c.req.param('id'));
    const set = isPracticeAttempt(a) ? await setInfoOf(c.env, a) : undefined;
    if (!a || !set) return c.json({ error: 'not_found' }, 404, noStore);
    if (a.finishedAt === null) return c.json({ error: 'open_required' }, 409, noStore);
    const [all, book, resolved] = await Promise.all([w.store.listAttempts(), bookOf(c.env, a), resolveKruCatalog(c.env)]);
    return c.json(resultResponse(a, set, all, book, resolved.catalog) satisfies KruAttemptResponse, 200, noStore);
  });

  // Opens an attempt to run it on this page (unfinished), or gives its results (finished).
  app.post('/attempts/:id/open', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const a = await w.store.getAttempt(c.req.param('id'));
    const set = isPracticeAttempt(a) ? await setInfoOf(c.env, a) : undefined;
    if (!a || !set) return c.json({ error: 'not_found' }, 404, noStore);
    // A finished one is only read (its results): not charged to the save allowance.
    if (a.finishedAt !== null) {
      const [all, book, resolved] = await Promise.all([w.store.listAttempts(), bookOf(c.env, a), resolveKruCatalog(c.env)]);
      return c.json(resultResponse(a, set, all, book, resolved.catalog), 200, noStore);
    }
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const ended = trialEnded(w);
    if (ended) return ended;
    const lockedOpen = paidOnlyPart(w, a.partId);
    if (lockedOpen) return lockedOpen;
    // Opening an unfinished attempt makes this page the one whose saves count (see openPage).
    // The answers and the page number come from the same transaction, so a save that the previous
    // page made just before is in the answers this page starts from.
    const opened = a.finishedAt === null ? await w.store.openPage(a.id) : null;
    if (opened) {
      const book = await bookOf(c.env, opened.attempt);
      return c.json(openResponse(opened.attempt, set, true, book, opened.epoch) satisfies KruAttemptResponse, 200, noStore);
    }
    // Finished (or gone: a restart elsewhere may have removed it meanwhile): only a finished one has results.
    const done = await w.store.getAttempt(a.id);
    if (!done || done.finishedAt === null) return c.json({ error: 'not_found' }, 404, noStore);
    const [all, book, resolved] = await Promise.all([w.store.listAttempts(), bookOf(c.env, done), resolveKruCatalog(c.env)]);
    return c.json(resultResponse(done, set, all, book, resolved.catalog), 200, noStore);
  });

  app.put('/attempts/:id/state', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const a = await w.store.getAttempt(c.req.param('id'));
    if (!isPracticeAttempt(a)) return c.json({ error: 'not_found' }, 404, noStore);
    if (a.finishedAt !== null) return c.json({ error: 'already_finished' }, 409, noStore);
    const ended = trialEnded(w);
    if (ended) return ended;
    const lockedSave = paidOnlyPart(w, a.partId);
    if (lockedSave) return lockedSave;
    const body = await readJson<{ state?: Partial<KruAttemptState>; epoch?: unknown; seq?: unknown; base?: unknown }>(c.req.raw);
    const s = body?.state;
    const ids = new Set(a.questionIds);
    const answers: Record<string, number | null> = {};
    let ok = !!s && typeof s.answers === 'object' && s.answers !== null && Array.isArray(s.flagged) && Number.isInteger(s.current);
    if (ok) {
      const book = await bookOf(c.env, a);
      for (const [k, v] of Object.entries(s!.answers!)) {
        // A choice must exist on that question: a saved state that can't be scored would leave a
        // late submit (which falls back to it) with no answers at all.
        if (!ids.has(k) || !(v === null || (Number.isInteger(v) && (v as number) >= 0 && (v as number) < book.get(k)!.choices.length))) ok = false;
        else answers[k] = v;
      }
    }
    const flagged = ok ? s!.flagged!.filter((f): f is string => typeof f === 'string' && ids.has(f)) : [];
    // When each answer and flag changed, so pages merge by the later change (mergeAttemptStates).
    const at = ok ? parseAttemptStamps(s!.at, ids) : null;
    if (!ok || !at) return c.json({ error: 'invalid_state' }, 400, noStore);
    const current = Math.max(0, Math.min(a.questionIds.length - 1, s!.current!));
    const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
    const saved = await w.store.saveState({
      id: a.id,
      state: { answers, flagged, current, at },
      now: Date.now(),
      epoch: int(body?.epoch),
      seq: int(body?.seq),
      base: snapshotRef(body?.base),
    });
    if (typeof saved === 'object') return snapshotChanged(saved.conflict);
    // A page that is no longer the one running this attempt (opened again elsewhere), or a save
    // older than one already stored: refused, so it can't put back old answers.
    if (saved === 'stale') return c.json({ error: 'stale_page' }, 409, noStore);
    if (saved === 'time_up') return c.json({ error: 'time_up' }, 409, noStore);
    if (saved === 'finished') return c.json({ error: 'already_finished' }, 409, noStore);
    if (saved === 'not_found') return c.json({ error: 'not_found' }, 404, noStore);
    return c.body(null, 204, noStore);
  });

  app.post('/attempts/:id/submit', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await rateLimited(c, w.user.id);
    if (limited) return limited;
    const a = await w.store.getAttempt(c.req.param('id'));
    const set = isPracticeAttempt(a) ? await setInfoOf(c.env, a) : undefined;
    if (!a || !set) return c.json({ error: 'not_found' }, 404, noStore);
    const resolved = await resolveKruCatalog(c.env);
    let finished = a;
    if (a.finishedAt === null) {
      const ended = trialEnded(w);
      if (ended) return ended;
      const body = await readJson<{ answers?: unknown; epoch?: unknown; base?: unknown }>(c.req.raw);
      const epoch = typeof body?.epoch === 'number' && Number.isInteger(body.epoch) ? body.epoch : null;
      const book = await bookOf(c.env, a);
      const scored = scoreFor(a.questionIds, body?.answers, book);
      if (!scored) return c.json({ error: 'invalid_answers' }, 400, noStore);
      const now = Date.now();
      const elapsed = Math.max(0, Math.round((now - a.startedAt) / 1000));
      const late = a.limitSec !== null && elapsed > a.limitSec + SUBMIT_GRACE_SEC;
      const usedSec = a.limitSec === null ? elapsed : Math.min(a.limitSec, elapsed);
      let done: Awaited<ReturnType<typeof w.store.finishAttempt>> = 'changed';
      // Too late to count the answers sent now: score what was saved before the time ran out, read
      // again now. A save accepted meanwhile (one sent in time but slow to arrive) makes the store
      // refuse that reading ('changed'): read and score again, so it is counted.
      for (let tries = 0; done === 'changed' && tries < 3; tries++) {
        let fallback: SnapshotRef | null = null;
        if (late) {
          const latest = (await w.store.getAttempt(a.id)) ?? a;
          const saved = Object.entries(latest.state?.answers ?? {}).map(([questionId, choice]) => ({ questionId, choice }));
          scored.splice(0, scored.length, ...(scoreFor(a.questionIds, saved, book) ?? []));
          fallback = { epoch: latest.savedEpoch, seq: latest.savedSeq };
        }
        const correct = scored.filter((x) => x.correct).length;
        const pct = set.kind === 'full' ? fullSetPct(resolved.catalog, a.partId, scored, pinnedMarksOf(a)) : scored.length > 0 ? Math.round((correct / scored.length) * 100) : 0;
        done = await w.store.finishAttempt({ id: a.id, answers: scored, partId: a.partId, usedSec, now, pct, epoch, base: snapshotRef(body?.base), fallback });
      }
      if (done === 'changed') return c.json({ error: 'busy' }, 503, noStore);
      // Dropped meanwhile ("เริ่มใหม่" in another tab).
      if (!done) return c.json({ error: 'not_found' }, 404, noStore);
      // Another page runs this attempt now (opened again elsewhere): its answers are the ones that count.
      if (done === 'stale') return c.json({ error: 'stale_page' }, 409, noStore);
      // The page before saved after this one opened: merge those answers first, then send again.
      if ('conflict' in done) return snapshotChanged(done.conflict);
      finished = done;
      // Counts people per exam set for the admin table; never blocks the learner's result.
      if (a.kind === 'set') {
        c.executionCtx.waitUntil(
          c.env.DB.prepare(
            `INSERT INTO set_run (set_id, user_id, finished_at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?2)
             ON CONFLICT (set_id, user_id) DO UPDATE SET finished_at = excluded.finished_at`,
          )
            .bind(a.refId, w.user.id, now)
            .run()
            .catch(() => undefined),
        );
      }
    }
    const [all, book] = await Promise.all([w.store.listAttempts(), bookOf(c.env, finished)]);
    return c.json(resultResponse(finished, set, all, book, resolved.catalog), 200, noStore);
  });

  // ---- history and analysis ---------------------------------------------------------------------

  app.get('/history', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const partId = (c.req.query('part') ?? 'a') as KruPartId;
    const resolved = await resolveKruCatalog(c.env);
    if (!resolved.catalog.parts.some((p) => p.id === partId)) return c.json({ error: 'not_found' }, 404, noStore);
    const attempts = await w.store.listAttempts();
    const body: KruHistoryResponse = {
      partId,
      ...practiceHistory(resolved.catalog, attempts, partId),
      nextSet: nextNewSet(setsOf(resolved.catalog, partId), attempts),
      nextBySubject: Object.fromEntries(
        (resolved.catalog.parts.find((p) => p.id === partId)?.subjects ?? []).map((s) => [s.id, nextNewSet(setsOf(resolved.catalog, partId, s.id), attempts)]),
      ),
      latestFull: latestFullSet(resolved.catalog, attempts, partId),
    };
    return c.json(body, 200, noStore);
  });

  app.get('/analysis', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const now = Date.now();
    const [answers, attempts, resolved] = await Promise.all([w.store.answers({ since: 0 }), w.store.listAttempts(), resolveKruCatalog(c.env)]);
    const analysis = kruAnalysis(resolved.catalog, answers as AnsweredQuestion[], now, 7, activeLearning().subjectPassPct);
    const partFocusMap = {} as KruAnalysisResponse['partFocus'];
    const latestFull = {} as KruAnalysisResponse['latestFull'];
    for (const p of analysis.parts) {
      partFocusMap[p.partId] = partFocus(p);
      latestFull[p.partId] = latestFullSet(resolved.catalog, attempts, p.partId);
    }
    const body: KruAnalysisResponse = { analysis, partFocus: partFocusMap, latestFull, empty: answers.length === 0 };
    return c.json(body, 200, noStore);
  });

  return app;
}

