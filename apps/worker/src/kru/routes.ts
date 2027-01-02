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
  type KruAnalysis,
  type KruAnalysisResponse,
  type KruAttempt,
  type KruAttemptResponse,
  type KruAttemptState,
  type KruCatalog,
  type KruCatalogResponse,
  type KruNoticesResponse,
  type NoticePrefs,
  type PartAnalysis,
  type ScoreLine,
  type SubjectAnalysis,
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
  scoreStatus,
  setsOf,
  suggestPlan,
  timeLimitSec,
  trialStatus,
} from '@beeready/shared';
import { type Context, Hono } from 'hono';

import type { Env } from '../env';
import { PLACEHOLDER_EMAIL } from '../billing';
import { readJsonLimited } from '../http';
import { isChoosing, type SignupPick } from '../signup-plan';
import { deletePushToken, listNotices, loadPrefs, markRead, parseStoredPrefs, patchPrefs, savePrefs, savePushToken, validPushToken } from '../notices';
import { kruObjectName, type UserProgress } from '../progress-do';
import { promoConfig } from '../promo';
import { activeLearning, activeOfficialDates, getSettingsGen, loadSettings, maxDevices } from './settings';
import { catalog, kruQuestions, lessonContent, partOfSubject, publicQuestion } from './content';
import {
  type ResolvedKruCatalog,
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
import type { AnalysisSummary, KruOp, KruStore, ScoredKruAnswer, SnapshotRef, StoredAttempt } from './store';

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
const revalidatePrivate = { 'Cache-Control': 'private, no-cache' };
const HAS_SESSION_COOKIE_RE = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/;

function makeWeakEtag(version: string | undefined, trial: string | undefined, suffix = ''): string {
  const base = `${version ?? 'bundled'}:${getSettingsGen()}:${trial ?? 'none'}${suffix}`;
  return `W/"${base.replace(/"/g, '')}"`;
}

function ifNoneMatchMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const target = etag.replace(/^W\//i, '').trim();
  for (const raw of header.split(',')) {
    const token = raw.trim();
    if (token === '*') return true;
    if (token.replace(/^W\//i, '') === target) return true;
  }
  return false;
}

function exactLine(correct: number, answered: number, passPct: number): ScoreLine {
  if (answered <= 0) return { pct: null, status: 'not-started', answered, gap: null };
  const exact = Math.round((correct / answered) * 100 * 1e9) / 1e9;
  const below = exact < passPct;
  const pct = below ? Math.min(Math.round(exact), passPct - 1) : Math.round(exact);
  return { pct, status: scoreStatus(exact, passPct), answered, gap: Math.max(0, passPct - pct) };
}

function weightedExact(items: { exact: number | null; weight: number }[]): number | null {
  const started = items.filter((i) => i.exact !== null && i.weight > 0);
  const weight = started.reduce((n, i) => n + i.weight, 0);
  return weight ? started.reduce((n, i) => n + (i.exact as number) * i.weight, 0) / weight : null;
}

function lineFromExact(exact: number | null, answered: number, passPct: number): ScoreLine {
  if (exact === null) return { pct: null, status: 'not-started', answered, gap: null };
  const snapped = Math.round(exact * 1e9) / 1e9;
  const below = snapped < passPct;
  const pct = below ? Math.min(Math.round(snapped), passPct - 1) : Math.round(snapped);
  return { pct, status: scoreStatus(snapped, passPct), answered, gap: Math.max(0, passPct - pct) };
}

/** Builds KruAnalysis directly from pre-aggregated SQLite rows, matching @beeready/shared kruAnalysis() exactly. */
function analysisFromSummary(
  activeCatalog: KruCatalog,
  summary: AnalysisSummary,
  subjectPassPct?: Record<string, number>,
): KruAnalysis {
  const passPct = activeCatalog.passPct;
  const bySubject = new Map<string, { c: number; n: number }>();
  const byTopic = new Map<string, { c: number; n: number }>();
  for (const r of summary.rows) {
    const s = bySubject.get(r.subjectId) ?? { c: 0, n: 0 };
    s.c += r.correct;
    s.n += r.answered;
    bySubject.set(r.subjectId, s);
    const t = byTopic.get(r.topicId) ?? { c: 0, n: 0 };
    t.c += r.correct;
    t.n += r.answered;
    byTopic.set(r.topicId, t);
  }
  const exactOf = (map: Map<string, { c: number; n: number }>, key: string) => {
    const t = map.get(key);
    return t && t.n > 0 ? (t.c / t.n) * 100 : null;
  };
  const partExact = new Map<KruPartId, number | null>();
  const parts: PartAnalysis[] = activeCatalog.parts.map((p) => {
    const subjects: SubjectAnalysis[] = p.subjects.map((s) => {
      const sPass = subjectPassPct?.[s.id] ?? s.passPct ?? passPct;
      const st = bySubject.get(s.id);
      return {
        subjectId: s.id,
        title: s.title,
        shortTitle: s.shortTitle,
        passPct: sPass,
        ...exactLine(st?.c ?? 0, st?.n ?? 0, sPass),
        topics: s.topics.map((t) => {
          const tt = byTopic.get(t.id);
          return { topicId: t.id, title: t.title, ...exactLine(tt?.c ?? 0, tt?.n ?? 0, sPass) };
        }),
      };
    });
    const exact = weightedExact(p.subjects.map((s) => ({ exact: exactOf(bySubject, s.id), weight: s.fullMarks })));
    partExact.set(p.id, exact);
    const total = lineFromExact(exact, subjects.reduce((n, s) => n + s.answered, 0), passPct);
    return { partId: p.id, title: p.title, subjects, ...total };
  });
  const overallParts = parts.filter((p) => p.pct !== null);
  const overall = {
    ...lineFromExact(
      weightedExact(activeCatalog.parts.map((p) => ({ exact: partExact.get(p.id) ?? null, weight: p.fullMarks }))),
      parts.reduce((n, p) => n + p.answered, 0),
      passPct,
    ),
    partIds: overallParts.map((p) => p.partId),
  };
  const lowest = [...overallParts].sort((a, b) => (a.pct as number) - (b.pct as number))[0];
  const subjectsByPct = parts
    .flatMap((p) => p.subjects.filter((s) => s.pct !== null).map((s) => ({ partId: p.partId, label: `${p.title} · ${s.title}`, pct: s.pct })))
    .sort((a, b) => (a.pct as number) - (b.pct as number));
  const notStarted = parts.filter((p) => p.pct === null).map((p) => ({ partId: p.partId, label: `${p.title} · ยังไม่ได้เริ่ม`, pct: null as number | null }));
  return {
    windowDays: summary.windowDays,
    passPct,
    overall,
    parts,
    focusPartId: lowest?.partId ?? null,
    focus: [...subjectsByPct, ...notStarted].slice(0, 3),
  };
}

/**
 * Claims `handle` (already normalised and well formed) for the learner in D1, where the handle is
 * the primary key: two learners can never hold the same one. Changing it frees the old one.
 * Returns false when someone else has it or the user no longer exists.
 */
async function claimUsername(db: D1Database, userId: string, handle: string): Promise<boolean> {
  const row = await db.prepare('SELECT user_id FROM kru_username WHERE handle = ?1').bind(handle).first<{ user_id: string }>();
  if (row) return row.user_id === userId;
  try {
    const res = await db
      .prepare(
        `INSERT INTO kru_username (handle, user_id, created_at)
         SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?2)
         ON CONFLICT(user_id) DO UPDATE SET handle = excluded.handle, created_at = excluded.created_at`,
      )
      .bind(handle, userId, Date.now())
      .run();
    return (res.meta.changes ?? 0) > 0;
  } catch (e) {
    // Taken by another learner between the read and the write.
    if (String(e).includes('UNIQUE')) return false;
    throw e;
  }
}

/** Restores the previous handle (or deletes the newly claimed row) if DO save fails after claiming. */
async function releaseUsername(db: D1Database, userId: string, claimedHandle: string, prevHandle?: string | null): Promise<void> {
  try {
    if (prevHandle) {
      await db.prepare('UPDATE kru_username SET handle = ?1 WHERE user_id = ?2 AND handle = ?3').bind(prevHandle, userId, claimedHandle).run();
    } else {
      await db.prepare('DELETE FROM kru_username WHERE user_id = ?1 AND handle = ?2').bind(userId, claimedHandle).run();
    }
  } catch {
    // Best effort rollback: avoid masking the original DO error.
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
// biome-ignore lint/suspicious/noExplicitAny: any route of this app
async function writeLimited(c: Context<AppEnv, any, any>, userId: string, opts: { noteKru?: boolean } = {}): Promise<Response | null> {
  const { success } = await c.env.ANSWER_CHECK_LIMIT.limit({ key: `kru-write:${userId}` });
  if (!success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
  if (opts.noteKru !== false) await noteLearner(c.env.DB, userId);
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
function providersFrom(results: { provider_id: string }[]): SignInProvider[] {
  const seen = new Set<SignInProvider>();
  for (const r of results) {
    const mapped = mapProvider(r.provider_id);
    if (mapped) seen.add(mapped);
  }
  return [...seen];
}

const MAX_BODY_BYTES = 64 * 1024;

/** Reads JSON with the shared streaming 64 KiB cap; oversized payloads return 413. */
async function readJson<T>(req: Request, emptyAs?: T): Promise<{ ok: true; data: T | null } | { ok: false; error: Response }> {
  const res = await readJsonLimited<T>(req, MAX_BODY_BYTES, emptyAs);
  if (res.ok) return res;
  if (res.tooLarge) return { ok: false, error: Response.json({ error: 'payload_too_large' }, { status: 413, headers: noStore }) };
  return { ok: true, data: null };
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
async function setInfoOf(env: Env, a: StoredAttempt, resolved?: ResolvedKruCatalog): Promise<KruSetInfo | undefined> {
  if (a.kind === 'set') return (await resolveSetInfo(env, a.refId, resolved)) ?? ((a.info as KruSetInfo | null) ?? undefined);
  return (a.info as KruSetInfo | null) ?? undefined;
}

function partOfSubjectIn(subjectId: string, resolved?: ResolvedKruCatalog): KruPartId | undefined {
  if (resolved) {
    const fromCatalog = kruSubject(resolved.catalog, subjectId)?.partId;
    if (fromCatalog) return fromCatalog;
    const fromTrack = resolved.tracks?.find((t) => t.subjectId === subjectId)?.partId;
    if (fromTrack) return fromTrack;
  }
  return partOfSubject(subjectId);
}

/** Deterministic daily question picker: weakest subjects first, then unanswered questions, seeded by Bangkok day. */
async function pickDailyQuestions(
  env: Env,
  target: number,
  summary: AnalysisSummary,
  answeredIds: ReadonlySet<string>,
  day: string,
  majorId?: string | null,
  allowedParts?: ReadonlySet<string>,
  resolvedIn?: ResolvedKruCatalog,
): Promise<KeyedQuestion[]> {
  const resolved = resolvedIn ?? (await resolveKruCatalog(env));
  const analysis = analysisFromSummary(resolved.catalog, summary, activeLearning().subjectPassPct);
  const visibleParts = allowedParts ? analysis.parts.filter((p) => allowedParts.has(p.partId)) : analysis.parts;
  const subjectRank = new Map<string, number>();
  const started = visibleParts
    .flatMap((p) => p.subjects.filter((s) => s.pct !== null))
    .sort((a, b) => (a.pct as number) - (b.pct as number) || a.subjectId.localeCompare(b.subjectId));
  const unstarted = visibleParts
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
    allowedParts,
  });

  return candidates
    .filter((q) => {
      if (!allowedParts) return true;
      const p = partOfSubjectIn(q.subjectId, resolved);
      return !!p && allowedParts.has(p);
    })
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

/** The keyed questions to pin on a start, in order (skipping missing ids safely). */
function pinOf(ids: string[]): KeyedQuestion[] {
  const out: KeyedQuestion[] = [];
  for (const id of ids) {
    const q = kruQuestions.get(id);
    if (q) out.push(q);
  }
  return out;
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

/** Scores answers against the attempt's questions. Unknown, missing, or repeated ids make it invalid. */
function scoreFor(questionIds: string[], input: unknown, book: QuestionBook = kruQuestions): ScoredKruAnswer[] | null {
  if (!Array.isArray(input) || input.length > MAX_BODY_ANSWERS) return null;
  const allowed = new Set(questionIds);
  const choices = new Map<string, number | null>();
  for (const a of input as { questionId?: unknown; choice?: unknown }[]) {
    if (typeof a?.questionId !== 'string' || !allowed.has(a.questionId) || choices.has(a.questionId)) return null;
    const q = book.get(a.questionId);
    if (!q) return null;
    // Whole numbers only, never coerced (false or "1" are not choices); null or absent = skipped.
    const choice = a.choice === null || a.choice === undefined ? null : a.choice;
    if (choice !== null && !(typeof choice === 'number' && Number.isInteger(choice) && choice >= 0 && choice < q.choices.length)) return null;
    choices.set(a.questionId, choice);
  }
  const out: ScoredKruAnswer[] = [];
  for (const id of questionIds) {
    const q = book.get(id);
    if (!q) return null;
    const choice = choices.get(id) ?? null;
    const partId = partOfSubject(q.subjectId);
    out.push({ questionId: id, ...(partId ? { partId } : {}), subjectId: q.subjectId, topicId: q.topicId, choice, correct: choice === q.answerIndex });
  }
  return out;
}

function reviewOf(answers: ScoredKruAnswer[], book: QuestionBook = kruQuestions): KruReviewItem[] {
  const out: KruReviewItem[] = [];
  for (const a of answers) {
    const q = book.get(a.questionId);
    if (!q) continue;
    out.push({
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
    });
  }
  return out;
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
    questions: a.questionIds.flatMap((id) => {
      const q = book.get(id);
      return q ? [publicQuestion(q)] : [];
    }),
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
  const topicTitles = new Map<string, string>();
  for (const p of activeCatalog.parts) {
    for (const s of p.subjects) {
      for (const t of s.topics) topicTitles.set(t.id, t.title);
    }
  }
  const attempt = summary(a);
  const earlier = all.filter((x) => x.kind === a.kind && x.refId === a.refId && x.id !== a.id && x.finishedAt !== null && x.finishedAt <= (a.finishedAt ?? 0));
  return {
    status: 'finished',
    attempt,
    set,
    passPct: activeCatalog.passPct,
    passed: isPass(attempt, activeCatalog.passPct),
    byTopic: [...topics].map(([topicId, t]) => ({ topicId, title: topicTitles.get(topicId) ?? topicId, ...t, pct: t.total > 0 ? Math.round((t.correct / t.total) * 100) : 0 })),
    questions: a.questionIds.flatMap((id) => {
      const q = book.get(id);
      return q ? [publicQuestion(q)] : [];
    }),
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
    // Public username availability check skips session pre-fetching.
    const skipSession = c.req.path.endsWith('/username');
    // The session check starts at once, beside the settings read, so the two database trips run
    // side by side instead of one after the other. who() takes this answer (same fresh check).
    const checkSession = async (): Promise<{ user: SessionUser; sessionId: string | null } | null> => {
      if (deps.userSession) return deps.userSession(c, { fresh: true });
      const user = await deps.user(c, { fresh: true });
      return user ? { user, sessionId: null } : null;
    };
    const cookieHeader = c.req.raw.headers.get('cookie');
    const early = !skipSession && cookieHeader && HAS_SESSION_COOKIE_RE.test(cookieHeader) ? checkSession() : null;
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
   * Only wakes the DO and runs the trial/pass D1 batch when `needAccess` or `withTrial` is set.
   */
  async function who(
    c: Parameters<KruDeps['user']>[0],
    opts: { needAccess?: boolean; withTrial?: boolean; withProviders?: boolean; withProfile?: boolean } = {},
  ) {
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
    const fetchTrial = Boolean(opts.needAccess || opts.withTrial);
    if (!fetchTrial && !opts.withProfile && !opts.withProviders) {
      mark(c.req.raw, 'data');
      return {
        user,
        sessionId,
        enrolledAt: null as number | null,
        trial: null as TrialStatus | null,
        passPlan: null as 'month' | 'year' | null,
        store,
        providers: null as SignInProvider[] | null,
        payEmail: null as string | null,
        profile: undefined as KruProfile | null | undefined,
      };
    }
    // The trial counts from joining ครูผู้ช่วย (the first profile save), not from when the account
    // was made: an older BeeReady account that joins now still gets the full trial.
    const now = Date.now();
    const storePromise: Promise<{ enrolledAt: number | null; profile: KruProfile | null | undefined }> =
      fetchTrial && opts.withProfile
        ? store.profileAndEnrolled()
        : fetchTrial
          ? store.enrolledAt().then((enrolledAt) => ({ enrolledAt, profile: undefined }))
          : opts.withProfile
            ? store.getProfile().then((profile) => ({ enrolledAt: null, profile }))
            : Promise.resolve({ enrolledAt: null, profile: undefined });
    const stmts: D1PreparedStatement[] = [];
    if (fetchTrial) {
      stmts.push(
        c.env.DB.prepare(
          `SELECT plan, expires_at FROM pass
           WHERE user_id = ?1 AND revoked_at IS NULL AND expires_at > ?2
           ORDER BY expires_at DESC`,
        ).bind(user.id, now),
        c.env.DB.prepare(`SELECT kind, expires_at FROM promo_claim WHERE user_id = ?`).bind(user.id),
        c.env.DB.prepare('SELECT plan, created_at, free_at FROM signup_plan WHERE user_id = ?').bind(user.id),
      );
    }
    const providersIdx = stmts.length;
    if (opts.withProviders) stmts.push(c.env.DB.prepare(PROVIDERS_SQL).bind(user.id), c.env.DB.prepare('SELECT email FROM pay_email WHERE user_id = ?').bind(user.id));

    const [stored, rows] = await Promise.all([
      storePromise,
      stmts.length > 0 ? c.env.DB.batch(stmts) : Promise.resolve([]),
    ]);
    mark(c.req.raw, 'data');

    const providers = opts.withProviders ? providersFrom((rows[providersIdx]?.results ?? []) as { provider_id: string }[]) : null;
    const payEmail = opts.withProviders ? ((rows[providersIdx + 1]?.results[0] as { email: string } | undefined)?.email ?? null) : null;
    if (!fetchTrial) {
      return {
        user,
        sessionId,
        enrolledAt: null as number | null,
        trial: null as TrialStatus | null,
        passPlan: null as 'month' | 'year' | null,
        store,
        providers,
        payEmail,
        profile: stored.profile,
      };
    }

    const enrolledAt = stored.enrolledAt;
    const passRows = (rows[0]?.results ?? []) as { plan: string; expires_at: number }[];
    let validPaid: number | null = null;
    let validGrant: number | null = null;
    let passPlan: 'month' | 'year' | null = null;
    for (const r of passRows) {
      if (r.plan === 'grant') {
        if (validGrant === null || r.expires_at > validGrant) validGrant = r.expires_at;
      } else if (validPaid === null || r.expires_at > validPaid) {
        validPaid = r.expires_at;
        passPlan = r.plan === 'month' || r.plan === 'year' ? r.plan : null;
      }
    }
    const claim = (rows[1]?.results[0] as { kind: string; expires_at: number } | undefined) ?? null;
    const pickRow = rows[2]?.results[0] as { plan: SignupPick['plan']; created_at: number; free_at: number | null } | undefined;
    const pick: SignupPick | null = pickRow ? { plan: pickRow.plan, createdAt: pickRow.created_at, freeAt: pickRow.free_at } : null;
    // Lessons and practice need the profile first (register step 1): it starts the trial clock.
    if (opts.needAccess && enrolledAt === null) return { error: Response.json({ error: 'profile_required' }, { status: 403, headers: noStore }) };
    const paid = validPaid !== null;
    // An account that picked a free trial after first picking a paid package counts its trial from that choice.
    const trialStart = pick?.freeAt != null ? Math.max(enrolledAt ?? now, pick.freeAt) : (enrolledAt ?? now);
    const baseTrial = trialStatus(trialStart, now, paid, promoConfig(c.env).trialDays);
    const grantActive = !paid && validGrant !== null;
    const choosing = !grantActive && isChoosing(c.env, pick, paid);
    const promoActive = !paid && !choosing && claim?.kind === 'promo' && claim.expires_at > now;
    let trial: TrialStatus;
    if (choosing) {
      // Payment is open and a paid package was picked: no free days until it is paid or the free trial is chosen.
      trial = { ...baseTrial, state: 'expired', daysLeft: 0, hasAccess: false, passUntil: null, planSource: 'expired', choosingPlan: pick.plan };
    } else if (promoActive || grantActive) {
      let lastDay = baseTrial.lastDay;
      let daysLeft = baseTrial.daysLeft;
      let planSource: TrialStatus['planSource'] = 'trial';
      let promoLastDay: string | null = null;
      if (promoActive) {
        promoLastDay = bangkokDay(claim.expires_at);
        const promoDaysLeft = Math.max(1, daysBetween(bangkokDay(now), promoLastDay) + 1);
        if (promoLastDay > lastDay) {
          lastDay = promoLastDay;
          daysLeft = promoDaysLeft;
        }
        planSource = 'promo';
      }
      if (grantActive && validGrant !== null) {
        // Free support day grants extend trial access without unlocking paid-only PDF exports.
        const grantLastDay = bangkokDay(validGrant);
        const grantDaysLeft = Math.max(1, daysBetween(bangkokDay(now), grantLastDay) + 1);
        if (grantLastDay > lastDay) {
          lastDay = grantLastDay;
          daysLeft = grantDaysLeft;
        }
        if (!promoLastDay || grantLastDay >= promoLastDay) planSource = 'trial';
      }
      trial = {
        ...baseTrial,
        state: 'trial',
        hasAccess: true,
        daysLeft,
        lastDay,
        passUntil: null,
        planSource,
      };
    } else {
      const planSource = paid ? 'pass' : baseTrial.state === 'trial' ? 'trial' : 'expired';
      trial = { ...baseTrial, passUntil: validPaid, planSource };
    }
    if (opts.needAccess && !trial.hasAccess) return { error: Response.json({ error: 'trial_ended' }, { status: 403, headers: noStore }) };
    return { user, sessionId, enrolledAt, trial, passPlan, store, providers, payEmail, profile: stored.profile };
  }

  /** An unfinished test is practice too: it can't be opened, saved or sent once the trial ended. */
  const trialEnded = (w: { trial: { hasAccess: boolean } | null }) =>
    w.trial?.hasAccess ? null : Response.json({ error: 'trial_ended' }, { status: 403, headers: noStore });
  // ภาค ข is for paid plans only, not the free trial or the launch promo (L, 2026-12-25): its
  // lessons, sets, flashcards and mistake practice answer 403 paid_only to an account without a pass.
  const paidOnlyPart = (w: { trial: { state: string } | null }, partId: string | undefined) =>
    partId && PAID_ONLY_PARTS.has(partId) && w.trial?.state !== 'paid' ? Response.json({ error: 'paid_only' }, { status: 403, headers: noStore }) : null;
  const opensPart = (w: { trial: { state: string } | null }, partId: string | undefined) => {
    if (!partId) return w.trial?.state === 'paid';
    return !PAID_ONLY_PARTS.has(partId) || w.trial?.state === 'paid';
  };
  const allowedPartsFor = (w: { trial: { state: string } | null }, resolved: ResolvedKruCatalog): ReadonlySet<string> | undefined =>
    w.trial?.state === 'paid'
      ? undefined
      : new Set(resolved.catalog.parts.map((p) => p.id).filter((id) => !PAID_ONLY_PARTS.has(id)));
  const paidOnlyAttempt = (
    w: { trial: { state: string } | null },
    a: StoredAttempt,
    book: QuestionBook,
    resolved: ResolvedKruCatalog,
  ): Response | null => {
    if (w.trial?.state === 'paid') return null;
    const locked = paidOnlyPart(w, a.partId);
    if (locked) return locked;
    for (const id of a.questionIds) {
      const q = book.get(id);
      if (!q) continue;
      if (!opensPart(w, partOfSubjectIn(q.subjectId, resolved))) {
        return Response.json({ error: 'paid_only' }, { status: 403, headers: noStore });
      }
    }
    return null;
  };

  app.get('/me', async (c) => {
    // Everything /me needs comes in the one trip who() already makes (database batch + the store).
    const w = await who(c, { withTrial: true, withProviders: true, withProfile: true });
    if ('error' in w) return w.error;
    const profile = w.profile ?? null;
    const providers = w.providers ?? [];
    const trial = w.trial!;
    const isPlaceholder = /\.invalid$/.test(w.user.email);
    const body: KruMeResponse = {
      user: {
        id: w.user.id,
        name: w.user.name,
        email: isPlaceholder ? null : w.user.email,
        payEmail: isPlaceholder ? w.payEmail : null,
        createdAt: createdMs(w.user),
        provider: providers[0] ?? null,
        providers,
      },
      trial,
      passUntil: trial.passUntil ?? null,
      passPlan: w.passPlan ?? null,
      planSource: trial.planSource,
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
    const limited = await writeLimited(c, w.user.id, { noteKru: false });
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
    const rawBody = await readJson<SourceInput>(c.req.raw);
    if (!rawBody.ok) return rawBody.error;
    const body = rawBody.data;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid_request' }, 400, noStore);
    const saved = await saveSource(c.env.DB, w.user.id, body);
    return c.json({ saved }, 200, noStore);
  });

  app.put('/profile', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const rawBody = await readJson<{ expectUserId?: unknown; partial?: unknown; ifAbsent?: unknown } & Record<string, unknown>>(c.req.raw);
    if (!rawBody.ok) return rawBody.error;
    const body = rawBody.data;
    // The account the form was filled for: if another tab signed in as someone else meanwhile,
    // saving would write this learner's details (birthday, notebook) into the other account.
    if (typeof body?.expectUserId !== 'string') return c.json({ error: 'invalid_request' }, 400, noStore);
    if (body.expectUserId !== w.user.id) return c.json({ error: 'account_changed' }, 409, noStore);
    const now = Date.now();
    const today = bangkokDay(now);

    // Validate full or merged partial profile BEFORE claiming any username in D1 so invalid
    // payloads never mutate kru_username or leave D1 and the DO out of sync.
    if (body.partial === true) {
      const patch = Object.fromEntries(PROFILE_KEYS.filter((k) => k in body).map((k) => [k, body[k]]));
      const stored = await w.store.getProfile();
      const merged: Record<string, unknown> = { ...(stored ?? {}), ...patch };
      const nb = patch.notebook;
      if (nb && typeof nb === 'object' && !Array.isArray(nb)) merged.notebook = { ...(stored?.notebook ?? {}), ...(nb as Record<string, unknown>) };
      const check = parseKruProfile(merged, today);
      if (!check.ok) return c.json({ error: 'invalid_profile', fields: check.errors }, 400, noStore);
      const nextHandle = check.profile.username;
      const claimed = Boolean(nextHandle && nextHandle !== stored?.username);
      if (claimed && nextHandle) {
        if (!(await claimUsername(c.env.DB, w.user.id, nextHandle))) return c.json(USERNAME_TAKEN, 409, noStore);
        patch.username = nextHandle;
      }
      try {
        const r = await w.store.patchProfile({ patch, now, today });
        if (!r.ok) {
          if (claimed && nextHandle) await releaseUsername(c.env.DB, w.user.id, nextHandle, stored?.username);
          return c.json({ error: 'invalid_profile', fields: r.errors }, 400, noStore);
        }
        // WSEC-27: delete the D1 kru_username row when the learner clears their username.
        if ('username' in patch && !r.profile.username && stored?.username) {
          await c.env.DB.prepare('DELETE FROM kru_username WHERE user_id = ?1 AND handle = ?2').bind(w.user.id, stored.username).run();
        }
        return c.json({ profile: r.profile }, 200, noStore);
      } catch (err) {
        if (claimed && nextHandle) await releaseUsername(c.env.DB, w.user.id, nextHandle, stored?.username);
        throw err;
      }
    }

    const parsed = parseKruProfile(body, today);
    if (!parsed.ok) return c.json({ error: 'invalid_profile', fields: parsed.errors }, 400, noStore);
    const ifAbsent = body.ifAbsent === true;
    const nextHandle = parsed.profile.username;
    let claimed = false;
    let prevHandle: string | null | undefined;
    if (nextHandle || !ifAbsent) {
      const stored = await w.store.getProfile();
      prevHandle = stored?.username;
      const keeps = ifAbsent && stored !== null;
      if (nextHandle && !keeps && stored?.username !== nextHandle) {
        if (!(await claimUsername(c.env.DB, w.user.id, nextHandle))) return c.json(USERNAME_TAKEN, 409, noStore);
        claimed = true;
      }
    }
    try {
      // ifAbsent: create only (register step 1); an existing profile is kept and sent back.
      const profile: KruProfile = await w.store.putProfile({ profile: parsed.profile, now, today, ifAbsent });
      if (claimed && ifAbsent && nextHandle && profile.username !== nextHandle) {
        await releaseUsername(c.env.DB, w.user.id, nextHandle, prevHandle);
      } else if (!ifAbsent && !profile.username && prevHandle) {
        // WSEC-27: delete the D1 kru_username row when the full profile save clears the username.
        await c.env.DB.prepare('DELETE FROM kru_username WHERE user_id = ?1 AND handle = ?2').bind(w.user.id, prevHandle).run();
      }
      return c.json({ profile }, 200, noStore);
    } catch (err) {
      if (claimed && nextHandle) await releaseUsername(c.env.DB, w.user.id, nextHandle, prevHandle);
      throw err;
    }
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
    const limited = await writeLimited(c, w.user.id, { noteKru: false });
    if (limited) return limited;
    const rawBody = await readJson<{ ids?: unknown }>(c.req.raw, {});
    if (!rawBody.ok) return rawBody.error;
    const body = rawBody.data;
    const ids = Array.isArray(body?.ids) ? body.ids.filter((x): x is string => typeof x === 'string' && x.length < 80) : null;
    await markRead(c.env.DB, w.user.id, ids);
    return c.body(null, 204, noStore);
  });

  /** Settings, and which channels this learner can get at all (LINE sign-in, a real email). */
  async function noticeSettings(env: Env, user: { id: string; email: string }, knownPrefs?: NoticePrefs) {
    let prefs: NoticePrefs;
    let saved = true;
    let hasLine = false;
    if (knownPrefs) {
      prefs = knownPrefs;
      const line = env.LINE_MESSAGING_TOKEN
        ? await env.DB.prepare(`SELECT 1 AS x FROM account WHERE user_id = ? AND provider_id = 'line' LIMIT 1`).bind(user.id).first('x')
        : null;
      hasLine = !!line;
    } else {
      const stmts: D1PreparedStatement[] = [
        env.DB.prepare(`SELECT prefs FROM notice_pref WHERE user_id = ?`).bind(user.id),
      ];
      if (env.LINE_MESSAGING_TOKEN) {
        stmts.push(env.DB.prepare(`SELECT 1 AS x FROM account WHERE user_id = ? AND provider_id = 'line' LIMIT 1`).bind(user.id));
      }
      const res = await env.DB.batch(stmts);
      const parsed = parseStoredPrefs((res[0]?.results[0] as { prefs: string } | undefined)?.prefs);
      prefs = parsed.prefs;
      saved = parsed.saved;
      hasLine = env.LINE_MESSAGING_TOKEN ? (res[1]?.results.length ?? 0) > 0 : false;
    }
    // The page shows the defaults switched on: opening it once keeps them, so the reminder it shows really comes.
    if (!saved) await savePrefs(env.DB, user.id, prefs);
    // LINE shows only once the OA is connected (LINE_MESSAGING_TOKEN), so no switch does nothing.
    return { prefs, has: { line: hasLine && !!env.LINE_MESSAGING_TOKEN, email: !!user.email && !PLACEHOLDER_EMAIL.test(user.email) } };
  }

  app.get('/notices/prefs', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    return c.json(await noticeSettings(c.env, w.user), 200, noStore);
  });

  app.put('/notices/prefs', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id, { noteKru: false });
    if (limited) return limited;
    const [{ prefs: current }, rawBody] = await Promise.all([
      loadPrefs(c.env.DB, w.user.id),
      readJson<Record<string, unknown>>(c.req.raw),
    ]);
    if (!rawBody.ok) return rawBody.error;
    const sent = rawBody.data;
    const parsed = parseNoticePrefs(sent, current);
    if (!parsed.ok) return c.json({ error: 'invalid_prefs', field: parsed.field }, 400, noStore);
    // Only the switches this request names are written, merged in the database, so quick taps on
    // several switches (separate requests at once) all stay.
    const patch: Record<string, unknown> = {};
    for (const k of Object.keys(parsed.prefs) as (keyof typeof parsed.prefs)[]) if (sent && k in sent) patch[k] = parsed.prefs[k];
    await patchPrefs(c.env.DB, w.user.id, parsed.prefs, patch as Partial<typeof parsed.prefs>);
    return c.json(await noticeSettings(c.env, w.user), 200, noStore);
  });

  app.post('/notices/push', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id, { noteKru: false });
    if (limited) return limited;
    const rawBody = await readJson<{ token?: unknown; platform?: unknown }>(c.req.raw);
    if (!rawBody.ok) return rawBody.error;
    const body = rawBody.data;
    if (!validPushToken(body?.token)) return c.json({ error: 'invalid_token' }, 400, noStore);
    await savePushToken(c.env.DB, w.user.id, body.token, typeof body.platform === 'string' ? body.platform : 'ios');
    return c.body(null, 204, noStore);
  });

  app.delete('/notices/push', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id, { noteKru: false });
    if (limited) return limited;
    const rawBody = await readJson<{ token?: unknown }>(c.req.raw, {});
    if (!rawBody.ok) return rawBody.error;
    const body = rawBody.data;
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
    const { marks: user, planStart: start } = await w.store.calendarData({ today });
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
    const [rawBody, resolved] = await Promise.all([
      readJson<{ clientId?: unknown }>(c.req.raw),
      resolveKruCatalog(c.env),
    ]);
    if (!rawBody.ok) return rawBody.error;
    const body = rawBody.data;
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
    const [resolved, rawBody] = await Promise.all([
      resolveKruCatalog(c.env),
      readJson(c.req.raw),
    ]);
    if (!rawBody.ok) return rawBody.error;
    const parsed = parseMarkInput(rawBody.data, resolved.catalog);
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
    const etag = makeWeakEtag(resolved.version, 'none');
    if (ifNoneMatchMatches(c.req.header('if-none-match'), etag)) {
      return new Response(null, { status: 304, headers: { ...revalidatePrivate, ETag: etag } });
    }
    const body: KruCatalogResponse = {
      catalog: resolved.catalog,
      source: resolved.source,
      ...(resolved.version !== undefined ? { version: resolved.version } : {}),
      ...(resolved.updatedAt !== undefined ? { updatedAt: resolved.updatedAt } : {}),
      ...(resolved.totalQuestions !== undefined ? { totalQuestions: resolved.totalQuestions } : {}),
      ...(resolved.flashcardCount !== undefined ? { flashcardCount: resolved.flashcardCount } : {}),
      ...(resolved.lessonCount !== undefined ? { lessonCount: resolved.lessonCount } : {}),
    };
    return c.json(body, 200, { ...revalidatePrivate, ETag: etag });
  });

  app.get('/flashcards', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    const partRaw = c.req.query('part')?.trim() || undefined;
    const subjectId = (c.req.query('subjectId') ?? c.req.query('subject'))?.trim() || undefined;
    const resolvedCatalog = await resolveKruCatalog(c.env);
    if (partRaw && !resolvedCatalog.catalog.parts.some((p) => p.id === partRaw)) return c.json({ error: 'not_found' }, 404, noStore);
    const lockedPart = paidOnlyPart(w, partRaw);
    if (lockedPart) return lockedPart;
    if (subjectId) {
      const lockedSubject = paidOnlyPart(w, partOfSubjectIn(subjectId, resolvedCatalog));
      if (lockedSubject) return lockedSubject;
    }
    const allowedParts = allowedPartsFor(w, resolvedCatalog);
    const topicId = (c.req.query('topicId') ?? c.req.query('topic'))?.trim() || undefined;
    const categoryId = c.req.query('categoryId')?.trim() || undefined;
    const majorId = c.req.query('majorId')?.trim() || undefined;
    const limitRaw = c.req.query('limit');
    const offsetRaw = c.req.query('offset');
    const limit = limitRaw !== undefined && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : undefined;
    const offset = offsetRaw !== undefined && Number.isFinite(Number(offsetRaw)) ? Number(offsetRaw) : undefined;
    const resolved = await resolveFlashcards(c.env, {
      part: partRaw as KruPartId | undefined,
      allowedParts,
      subjectId,
      topicId,
      categoryId,
      majorId,
      limit,
      offset,
    });
    const filterKey = `:${encodeURIComponent(partRaw ?? '')}:${encodeURIComponent(subjectId ?? '')}:${encodeURIComponent(topicId ?? '')}:${encodeURIComponent(categoryId ?? '')}:${encodeURIComponent(majorId ?? '')}:${limit ?? ''}:${offset ?? ''}`;
    const etag = makeWeakEtag(resolved.version ?? resolvedCatalog.version, w.trial?.state, filterKey);
    if (ifNoneMatchMatches(c.req.header('if-none-match'), etag)) {
      return new Response(null, { status: 304, headers: { ...revalidatePrivate, ETag: etag } });
    }
    const body: KruFlashcardsResponse = {
      source: resolved.source,
      ...(resolved.version !== undefined ? { version: resolved.version } : {}),
      ...(resolved.updatedAt !== undefined ? { updatedAt: resolved.updatedAt } : {}),
      total: resolved.total,
      cards: resolved.cards,
    };
    if (allowedParts && body.cards.some((card) => !opensPart(w, partOfSubjectIn(card.subjectId, resolvedCatalog)))) {
      body.cards = body.cards.filter((card) => opensPart(w, partOfSubjectIn(card.subjectId, resolvedCatalog)));
      body.total = Math.min(body.total, body.cards.length);
    }
    return c.json(body, 200, { ...revalidatePrivate, ETag: etag });
  });

  // ---- lessons ----------------------------------------------------------------------------------

  app.get('/lessons', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const [attempts, resolved] = await Promise.all([w.store.listAttempts(), resolveKruCatalog(c.env)]);
    const byLesson = new Map<string, { finishedAt: number; correct: number; total: number }[]>();
    for (const a of attempts) {
      if (a.kind !== 'quiz' || a.finishedAt === null) continue;
      let list = byLesson.get(a.refId);
      if (!list) {
        list = [];
        byLesson.set(a.refId, list);
      }
      list.push({ finishedAt: a.finishedAt, correct: a.correct, total: a.total });
    }
    const understanding: KruLessonsResponse['understanding'] = {};
    for (const l of resolved.catalog.lessons) {
      understanding[l.id] = lessonUnderstanding(byLesson.get(l.id) ?? []);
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
    const [resolvedQuiz, lessonState, flashcardCount] = await Promise.all([
      resolveLessonQuiz(c.env, content.info, content.doc.quiz),
      w.store.lessonData({ lessonId: content.info.id }),
      resolveFlashcards(c.env, { categoryId: `lesson:${content.info.id}`, limit: 1 }).then((r) => r.total),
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
    const body: KruLessonResponse & { flashcardCount: number } = {
      info: content.info,
      doc: content.doc,
      quiz: resolvedQuiz.questions.map(publicQuestion),
      quizRev: revisionOf(resolvedQuiz.questions),
      seen: lessonState.seen,
      understanding: lessonUnderstanding(
        lessonState.attempts.filter((a) => a.finishedAt !== null).map((a) => ({ finishedAt: a.finishedAt!, correct: a.correct, total: a.total })),
      ),
      flashcardCount,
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
  const nameFromProfile = (profile: KruProfile | null | undefined, userName?: string | null) =>
    (profile?.fullName?.trim() || profile?.nickname?.trim() || userName?.trim() || '').slice(0, 80);

  app.get('/lessons/:id/print', async (c) => {
    const w = await who(c, { needAccess: true, withProfile: true });
    if ('error' in w) return w.error;
    // Lesson PDF export is for paid plans only (L, 2026-12-20); free-trial learners see the button greyed out.
    if (w.trial?.state !== 'paid') return c.json({ error: 'paid_only' }, 403, noStore);
    const limited = await rateLimited(c, w.user.id);
    if (limited) return limited;
    const lesson = await printLesson(c.env, c.req.param('id'));
    if (!lesson) return c.json({ error: 'not_found' }, 404, noStore);
    return c.json({ lessons: [lesson], userName: nameFromProfile(w.profile, w.user.name) } satisfies KruPrintResponse, 200, noStore);
  });

  // The whole set in one file is for paid plans only (L, 2026-12-15); single lessons too (2026-12-20).
  // Filter by optional ?part=a|b|c and ?majorId=major-XX (defaulting to the learner's profile majorId)
  // so printing stays fast and within Worker memory limits even with all majors in R2.
  app.get('/print/all', async (c) => {
    const w = await who(c, { needAccess: true, withProfile: true });
    if ('error' in w) return w.error;
    if (w.trial?.state !== 'paid') return c.json({ error: 'paid_only' }, 403, noStore);
    const { success } = await c.env.EXPORT_LIMIT.limit({ key: `kru-print:${w.user.id}` });
    if (!success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const partParam = c.req.query('part')?.trim() || undefined;
    if (partParam && !catalog.parts.some((p) => p.id === partParam)) return c.json({ error: 'not_found' }, 404, noStore);
    const majorParam = c.req.query('majorId')?.trim() || undefined;
    const resolved = await resolveKruCatalog(c.env);
    const activeMajorId = majorParam && isKruMajorId(majorParam) ? majorParam : (w.profile?.majorId ?? undefined);
    const ordered = resolved.catalog.lessons
      .filter((l) => l.ready)
      .filter((l) => !partParam || l.partId === partParam)
      .filter((l) => !l.majorId || (activeMajorId ? l.majorId === activeMajorId : false))
      .sort((a, b) => (a.partId === b.partId ? a.order - b.order : a.partId < b.partId ? -1 : 1));
    // Stream KruPrintResponse JSON chunk-by-chunk per lesson batch so isolate RAM never holds all
    // rendered lessons plus the full serialized string simultaneously. (HTML rendering stays client-side
    // via renderPrintHtml in @beeready/shared/kru/print.)
    const userName = nameFromProfile(w.profile, w.user.name);
    const encoder = new TextEncoder();
    const env = c.env;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          controller.enqueue(encoder.encode(`{"userName":${JSON.stringify(userName)},"lessons":[`));
          let emitted = 0;
          for (let i = 0; i < ordered.length; i += 4) {
            const batch = await Promise.all(ordered.slice(i, i + 4).map((l) => printLesson(env, l.id)));
            for (const item of batch) {
              if (!item) continue;
              controller.enqueue(encoder.encode(`${emitted === 0 ? '' : ','}${JSON.stringify(item)}`));
              emitted += 1;
            }
          }
          controller.enqueue(encoder.encode(']}'));
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...noStore,
      },
    });
  });

  app.put('/lessons/:id/reading', async (c) => {
    const w = await who(c, { needAccess: true });
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const [content, rawBody] = await Promise.all([
      resolveLessonContent(c.env, c.req.param('id')),
      readJson<{ seen?: unknown; expectUserId?: unknown }>(c.req.raw),
    ]);
    if (!rawBody.ok) return rawBody.error;
    if (!content) return c.json({ error: 'not_found' }, 404, noStore);
    const lockedLesson = paidOnlyPart(w, content.info.partId);
    if (lockedLesson) return lockedLesson;
    const body = rawBody.data;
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
    const signedIn = await who(c, { withTrial: true });
    if ('error' in signedIn) return signedIn.error;
    const limited = await rateLimited(c, signedIn.user.id);
    if (limited) return limited;
    const rawBody = await readJson<{ answers?: unknown; submissionId?: unknown; quizRev?: unknown }>(c.req.raw);
    if (!rawBody.ok) return rawBody.error;
    const body = rawBody.data;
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
    const subjectId = (c.req.query('subjectId') ?? c.req.query('subject'))?.trim() || undefined;
    const majorId = c.req.query('majorId')?.trim() || undefined;
    const resolved = await resolveKruCatalog(c.env);
    const filterKey = `:${encodeURIComponent(partRaw ?? '')}:${encodeURIComponent(subjectId ?? '')}:${encodeURIComponent(majorId ?? '')}`;
    const etag = makeWeakEtag(resolved.version, 'none', filterKey);
    if (ifNoneMatchMatches(c.req.header('if-none-match'), etag)) {
      return new Response(null, { status: 304, headers: { ...revalidatePrivate, ETag: etag } });
    }
    const res = await listKruSets(
      c.env,
      {
        partId: partRaw as KruPartId | undefined,
        subjectId,
        majorId,
      },
      resolved,
    );
    return c.json(res, 200, { ...revalidatePrivate, ETag: etag });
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
    const w = await who(c, { needAccess: true, withProfile: true });
    if ('error' in w) return w.error;
    if (w.trial?.state !== 'paid') return c.json({ error: 'paid_only' }, 403, noStore);
    const limited = await rateLimited(c, w.user.id);
    if (limited) return limited;
    const content = await resolveSetContent(c.env, c.req.param('id'));
    if (!content) return c.json({ error: 'not_found' }, 404, noStore);
    const questions = content.questions.map(publicQuestion);
    const { id, kind, title, partId } = content.info;
    return c.json(
      {
        set: { id, kind, title, partTitle: kruPart(catalog, partId)?.title ?? '', questions, sections: printSections(questions, (s) => kruSubject(catalog, s)?.shortTitle) },
        userName: nameFromProfile(w.profile, w.user.name),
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
    const [content, rawBody] = await Promise.all([
      resolveSetContent(c.env, c.req.param('id')),
      readJson<{ timerOn?: unknown; minutes?: unknown; discardId?: unknown }>(c.req.raw, {}),
    ]);
    if (!rawBody.ok) return rawBody.error;
    if (!content) return c.json({ error: 'not_found' }, 404, noStore);
    const lockedStart = paidOnlyPart(w, content.info.partId);
    if (lockedStart) return lockedStart;
    // discardId: "เริ่มใหม่" over the unfinished attempt the learner saw (only that one is dropped).
    // No body means the defaults; a body that is not JSON (or too large) is refused, not guessed.
    const body = rawBody.data;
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
      if (!review) continue;
      questions.push({ questionId: r.id, partId: r.partId as KruPartId, subjectId: r.subjectId, savedAt: r.savedAt, question: publicQuestion(q), review });
    }
    return c.json({ lessons, questions } satisfies KruSavedResponse, 200, noStore);
  });

  app.put('/saved', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const rawBody = await readJson<Partial<KruSaveRequest>>(c.req.raw);
    if (!rawBody.ok) return rawBody.error;
    const body = rawBody.data;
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
      // Check kru_answers in DO before scanning R2 tracks so unanswered ids never trigger R2 reads.
      if (body.saved) {
        const answered = await w.store.hasAnswered(body.id);
        if (!answered) return c.json({ error: 'not_answered' }, 403, noStore);
        if (!(await findKruQuestions(c.env, [{ id: body.id, partId: part, subjectId: body.subjectId! }])).get(body.id)) {
          return c.json({ error: 'not_found' }, 404, noStore);
        }
      }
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
    const w = await who(c, { withTrial: true });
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
        ...(q ? { prompt: q.prompt, ...(w.trial?.hasAccess && opensPart(w, m.partId) ? { ...(q.passage ? { passage: q.passage } : {}), choices: q.choices } : {}) } : {}),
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
    const rawBody = await readJson<KruStartMistakesRequest>(c.req.raw, {});
    if (!rawBody.ok) return rawBody.error;
    const body = rawBody.data;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid_request' }, 400, noStore);
    const resolved = await resolveKruCatalog(c.env);
    const partId = body.partId;
    if (partId !== undefined && !resolved.catalog.parts.some((p) => p.id === partId)) return c.json({ error: 'invalid_request' }, 400, noStore);
    const lockedMistakes = paidOnlyPart(w, partId);
    if (lockedMistakes) return lockedMistakes;
    const subjectId = body.subjectId;
    if (subjectId !== undefined && (typeof subjectId !== 'string' || !subjectId)) return c.json({ error: 'invalid_request' }, 400, noStore);
    if (subjectId) {
      const lockedSubject = paidOnlyPart(w, partOfSubjectIn(subjectId, resolved));
      if (lockedSubject) return lockedSubject;
    }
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
      if (!opensPart(w, partOfSubjectIn(q.subjectId, resolved))) continue;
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
      partId: partId ?? partOfSubjectIn(firstQ.subjectId, resolved) ?? 'a',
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
    const lockedResumed = paidOnlyAttempt(w, attempt, book, resolved);
    if (lockedResumed) return lockedResumed;
    return c.json(openResponse(attempt, (await setInfoOf(c.env, attempt, resolved)) ?? info, resumed, book), resumed ? 200 : 201, noStore);
  });

  // ---- daily plan -------------------------------------------------------------------------------

  app.get('/daily', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const today = bangkokDay(Date.now());
    const target = activeLearning().dailyPlanSize;
    const [overview, resolved] = await Promise.all([
      w.store.dailyOverview({ today, since: Date.parse(`${today}T00:00:00+07:00`), refId: `daily:${today}` }),
      resolveKruCatalog(c.env),
    ]);
    const byPart = overview.todayByPart ?? {};
    const streakInfo = computeStreak(overview.activeDays, today);
    const poolSize = resolved.totalQuestions ? Math.max(kruQuestions.size, resolved.totalQuestions) : kruQuestions.size;
    const body: KruDailyPlanResponse = {
      day: today,
      target,
      doneToday: overview.doneToday,
      today: byPart,
      completed: overview.doneToday >= target,
      streak: streakInfo.current,
      longestStreak: streakInfo.longest,
      openAttemptId: overview.openAttemptId,
      questionCount: overview.openQuestionCount ?? Math.min(target, poolSize),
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
    const resolved = await resolveKruCatalog(c.env);
    // Check for an existing open daily attempt before picking questions (saves R2/CPU on resume).
    const existing = await w.store.dailyStartContext({ refId, since: 0, now });
    if (existing.open) {
      const existingBook = await bookOf(c.env, existing.open);
      const lockedOpen = paidOnlyAttempt(w, existing.open, existingBook, resolved);
      if (lockedOpen) return lockedOpen;
      const opened = await w.store.openPage(existing.open.id);
      if (opened) {
        const book = await bookOf(c.env, opened.attempt);
        const lockedAfterOpen = paidOnlyAttempt(w, opened.attempt, book, resolved);
        if (lockedAfterOpen) return lockedAfterOpen;
        const setInfo = (await setInfoOf(c.env, opened.attempt, resolved)) ?? {
          id: refId,
          partId: opened.attempt.partId,
          kind: 'subject',
          number: 1,
          title: 'แผนฝึกประจำวัน',
          questionCount: opened.attempt.questionIds.length,
          topicIds: [],
        };
        return c.json(openResponse(opened.attempt, setInfo, true, book, opened.epoch), 200, noStore);
      }
    }
    let summaryData: AnalysisSummary;
    let answeredIds: Set<string>;
    let profile: KruProfile | null;
    if (!existing.open && existing.summary && existing.answeredIds) {
      summaryData = existing.summary;
      answeredIds = new Set(existing.answeredIds);
      profile = existing.profile;
    } else {
      const [fetchedSummary, rawAnswers, fetchedProfile] = await Promise.all([
        w.store.analysisSummary({ now, windowDays: 7, includeAttempts: false }),
        w.store.answers({ since: 0 }),
        w.store.getProfile(),
      ]);
      summaryData = fetchedSummary;
      answeredIds = new Set(rawAnswers.map((a) => a.questionId));
      profile = fetchedProfile;
    }
    const allowedParts = allowedPartsFor(w, resolved);
    const pickedQuestions = await pickDailyQuestions(c.env, target, summaryData, answeredIds, today, profile?.majorId, allowedParts, resolved);
    if (pickedQuestions.length === 0) return c.json({ error: 'no_daily_questions' }, 404, noStore);
    const questionIds = pickedQuestions.map((q) => q.id);
    const firstQ = pickedQuestions[0]!;
    const info: KruSetInfo = {
      id: refId,
      partId: partOfSubjectIn(firstQ.subjectId, resolved) ?? 'a',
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
    const lockedResumed = paidOnlyAttempt(w, attempt, book, resolved);
    if (lockedResumed) return lockedResumed;
    return c.json(openResponse(attempt, (await setInfoOf(c.env, attempt, resolved)) ?? info, resumed, book), resumed ? 200 : 201, noStore);
  });

  // A read: the results of a finished attempt. An unfinished one is opened with POST .../open (it
  // changes which page runs it), so this answers 409 open_required for it and changes nothing.
  app.get('/attempts/:id', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const [a, resolved] = await Promise.all([w.store.getAttempt(c.req.param('id')), resolveKruCatalog(c.env)]);
    const set = isPracticeAttempt(a) ? await setInfoOf(c.env, a, resolved) : undefined;
    if (!a || !set) return c.json({ error: 'not_found' }, 404, noStore);
    if (a.finishedAt === null) return c.json({ error: 'open_required' }, 409, noStore);
    const [all, book] = await Promise.all([w.store.listAttempts(), bookOf(c.env, a)]);
    return c.json(resultResponse(a, set, all, book, resolved.catalog) satisfies KruAttemptResponse, 200, noStore);
  });

  // Opens an attempt to run it on this page (unfinished), or gives its results (finished).
  app.post('/attempts/:id/open', async (c) => {
    const w = await who(c, { withTrial: true });
    if ('error' in w) return w.error;
    const [a, resolved] = await Promise.all([w.store.getAttempt(c.req.param('id')), resolveKruCatalog(c.env)]);
    const set = isPracticeAttempt(a) ? await setInfoOf(c.env, a, resolved) : undefined;
    if (!a || !set) return c.json({ error: 'not_found' }, 404, noStore);
    // A finished one is only read (its results): not charged to the save allowance.
    if (a.finishedAt !== null) {
      const [all, book] = await Promise.all([w.store.listAttempts(), bookOf(c.env, a)]);
      return c.json(resultResponse(a, set, all, book, resolved.catalog), 200, noStore);
    }
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const ended = trialEnded(w);
    if (ended) return ended;
    const lockedOpen = paidOnlyPart(w, a.partId);
    if (lockedOpen) return lockedOpen;
    if (w.trial?.state !== 'paid') {
      const openBook = await bookOf(c.env, a);
      const lockedQ = paidOnlyAttempt(w, a, openBook, resolved);
      if (lockedQ) return lockedQ;
    }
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
    const [all, book] = await Promise.all([w.store.listAttempts(), bookOf(c.env, done)]);
    return c.json(resultResponse(done, set, all, book, resolved.catalog), 200, noStore);
  });

  app.put('/attempts/:id/state', async (c) => {
    const w = await who(c, { withTrial: true });
    if ('error' in w) return w.error;
    const limited = await writeLimited(c, w.user.id);
    if (limited) return limited;
    const rawBody = await readJson<{ state?: Partial<KruAttemptState>; epoch?: unknown; seq?: unknown; base?: unknown }>(c.req.raw);
    if (!rawBody.ok) return rawBody.error;
    const body = rawBody.data;
    const id = c.req.param('id');
    const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
    const isPaid = w.trial?.state === 'paid';
    const hasAccess = Boolean(w.trial?.hasAccess);
    const epoch = int(body?.epoch);
    const seq = int(body?.seq);
    const base = snapshotRef(body?.base);
    const now = Date.now();

    let resolved: ResolvedKruCatalog | undefined;
    let allowedParts: string[] | undefined;
    let subjectParts: Record<string, string> | undefined;
    if (!isPaid) {
      resolved = await resolveKruCatalog(c.env);
      const allowedSet = allowedPartsFor(w, resolved);
      allowedParts = allowedSet ? [...allowedSet] : undefined;
      subjectParts = {};
      for (const p of resolved.catalog.parts) {
        for (const s of p.subjects) subjectParts[s.id] = p.id;
      }
      for (const t of resolved.tracks ?? []) {
        if (!(t.subjectId in subjectParts)) subjectParts[t.subjectId] = t.partId;
      }
    }

    let saved = await w.store.saveStateValidated({
      id,
      state: body?.state,
      now,
      epoch,
      seq,
      base,
      hasAccess,
      isPaid,
      paidOnlyParts: [...PAID_ONLY_PARTS],
      allowedParts,
      subjectParts,
    });

    // Legacy fallback only for unpinned attempts without choice_counts or pinned questions.
    if (saved === 'need_book') {
      const a = await w.store.getAttempt(id);
      if (!isPracticeAttempt(a)) return c.json({ error: 'not_found' }, 404, noStore);
      if (a.finishedAt !== null) return c.json({ error: 'already_finished' }, 409, noStore);
      const ended = trialEnded(w);
      if (ended) return ended;
      const lockedSave = paidOnlyPart(w, a.partId);
      if (lockedSave) return lockedSave;
      const s = body?.state;
      const ids = new Set(a.questionIds);
      const answers: Record<string, number | null> = {};
      let ok = !!s && typeof s.answers === 'object' && s.answers !== null && !Array.isArray(s.answers) && Array.isArray(s.flagged) && Number.isInteger(s.current);
      const book = ok || !isPaid ? await bookOf(c.env, a) : null;
      if (!isPaid && book) {
        resolved ??= await resolveKruCatalog(c.env);
        const lockedQ = paidOnlyAttempt(w, a, book, resolved);
        if (lockedQ) return lockedQ;
      }
      if (ok && book) {
        for (const [k, v] of Object.entries(s!.answers!)) {
          const q = book.get(k);
          if (!ids.has(k) || !q || !(v === null || (Number.isInteger(v) && (v as number) >= 0 && (v as number) < q.choices.length))) ok = false;
          else answers[k] = v;
        }
      }
      const flagged = ok ? s!.flagged!.filter((f): f is string => typeof f === 'string' && ids.has(f)) : [];
      const at = ok ? parseAttemptStamps(s!.at, ids) : null;
      if (!ok || !at) return c.json({ error: 'invalid_state' }, 400, noStore);
      const current = a.questionIds.length > 0 ? Math.max(0, Math.min(a.questionIds.length - 1, s!.current!)) : 0;
      saved = await w.store.saveState({ id: a.id, state: { answers, flagged, current, at }, now, epoch, seq, base });
    }

    if (typeof saved === 'object') return snapshotChanged(saved.conflict);
    if (saved === 'trial_ended') return c.json({ error: 'trial_ended' }, 403, noStore);
    if (saved === 'paid_only') return c.json({ error: 'paid_only' }, 403, noStore);
    if (saved === 'invalid_state') return c.json({ error: 'invalid_state' }, 400, noStore);
    // A page that is no longer the one running this attempt (opened again elsewhere), or a save
    // older than one already stored: refused, so it can't put back old answers.
    if (saved === 'stale') return c.json({ error: 'stale_page' }, 409, noStore);
    if (saved === 'time_up') return c.json({ error: 'time_up' }, 409, noStore);
    if (saved === 'finished') return c.json({ error: 'already_finished' }, 409, noStore);
    if (saved === 'not_found') return c.json({ error: 'not_found' }, 404, noStore);
    return c.body(null, 204, noStore);
  });

  app.post('/attempts/:id/submit', async (c) => {
    const w = await who(c, { withTrial: true });
    if ('error' in w) return w.error;
    const limited = await rateLimited(c, w.user.id);
    if (limited) return limited;
    const [a, resolved] = await Promise.all([w.store.getAttempt(c.req.param('id')), resolveKruCatalog(c.env)]);
    const set = isPracticeAttempt(a) ? await setInfoOf(c.env, a, resolved) : undefined;
    if (!a || !set) return c.json({ error: 'not_found' }, 404, noStore);
    let finished: StoredAttempt & { earlier?: KruAttempt[] } = a;
    let loadedBook: QuestionBook | null = null;
    if (a.finishedAt === null) {
      const ended = trialEnded(w);
      if (ended) return ended;
      const lockedSubmit = paidOnlyPart(w, a.partId);
      if (lockedSubmit) return lockedSubmit;
      const rawBody = await readJson<{ answers?: unknown; epoch?: unknown; base?: unknown }>(c.req.raw);
      if (!rawBody.ok) return rawBody.error;
      const body = rawBody.data;
      const epoch = typeof body?.epoch === 'number' && Number.isInteger(body.epoch) ? body.epoch : null;
      const book = await bookOf(c.env, a);
      const lockedQ = paidOnlyAttempt(w, a, book, resolved);
      if (lockedQ) return lockedQ;
      loadedBook = book;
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
    const [all, book] = await Promise.all([
      finished.earlier ? Promise.resolve(finished.earlier) : w.store.listAttempts(),
      loadedBook ? Promise.resolve(loadedBook) : bookOf(c.env, finished),
    ]);
    return c.json(resultResponse(finished, set, all, book, resolved.catalog), 200, noStore);
  });

  // ---- history and analysis ---------------------------------------------------------------------

  app.get('/history', async (c) => {
    const w = await who(c);
    if ('error' in w) return w.error;
    const partId = (c.req.query('part') ?? 'a') as KruPartId;
    const [resolved, attempts] = await Promise.all([resolveKruCatalog(c.env), w.store.listAttempts()]);
    if (!resolved.catalog.parts.some((p) => p.id === partId)) return c.json({ error: 'not_found' }, 404, noStore);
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
    const [summaryData, resolved] = await Promise.all([
      w.store.analysisSummary({ now, windowDays: 7 }),
      resolveKruCatalog(c.env),
    ]);
    const analysis = analysisFromSummary(resolved.catalog, summaryData, activeLearning().subjectPassPct);
    const partFocusMap = {} as KruAnalysisResponse['partFocus'];
    const latestFull = {} as KruAnalysisResponse['latestFull'];
    for (const p of analysis.parts) {
      partFocusMap[p.partId] = partFocus(p);
      latestFull[p.partId] = latestFullSet(resolved.catalog, summaryData.attempts, p.partId);
    }
    const body: KruAnalysisResponse = { analysis, partFocus: partFocusMap, latestFull, empty: summaryData.empty };
    return c.json(body, 200, noStore);
  });

  return app;
}

