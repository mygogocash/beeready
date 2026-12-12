import {
  type AnswerInput,
  type AnswerReveal,
  type AttemptKind,
  type AttemptRequest,
  type AttemptScore,
  type AttemptSummary,
  type CheckResponse,
  type DailyGoal,
  type ExamResult,
  type FeaturesResponse,
  type Profile,
  type ProgressSummary,
  type RecordAttemptResponse,
  type ReportReason,
  type TopicStat,
  bangkokDay,
  computeReadiness,
  daysBetween,
  judgeExam,
  mergeUnitProgress,
} from '@beeready/shared';
import { useSyncExternalStore } from 'react';

import { ApiError, api } from './api';
import { DEFAULT_EXAM_ID, getExam, subjectsOf } from './content';

/**
 * Client state: one small external store (useSyncExternalStore), persisted to localStorage.
 *
 * The packs carry no answers; the server holds the answer key. A finished set is queued in
 * `pending` and sent to POST /api/attempts, which scores it and saves it in the user's Durable
 * Object in one write.
 * - Practice sets (lessons, drills) are checked one answer at a time (GET /api/check), so the
 *   device already knows the score: it is shown at once, and the set is sent in the background
 *   (optimistic, and tolerant of a dropped connection at the end).
 * - Mock exams and placement get no feedback until submit: their local result has `score: null`
 *   until the server's response fills it in (with the answer review).
 * `summary` is the server's summary with the still-pending scored sets applied on top, so the path,
 * streak and XP update without waiting.
 *
 * The profile lives in its own key (bee.profile.v1): the pre-paint script in +html.tsx reads it
 * to send first-time visitors to /welcome before anything renders.
 */

export const PROFILE_KEY = 'bee.profile.v1';
const STATE_KEY = 'bee.store.v1';
const MAX_RESULTS = 20;

export interface LocalResult {
  /** Attempt ID (also the idempotency key on the server). */
  id: string;
  kind: AttemptKind;
  examId: string;
  /** Unit ID, mock ID, "placement" or "drill". */
  setId: string;
  title: string;
  startedAt: number;
  finishedAt: number;
  durationSec: number;
  /** 0 until the server has scored a mock exam or placement quiz. */
  xp: number;
  /** null while a mock exam or placement quiz waits for the server's score. */
  score: AttemptScore | null;
  /** Mock exams: pass/fail per subject (judgeExam). */
  exam?: ExamResult;
  /** Answer and explanation per question ID, as revealed by the server (checks, or the review). */
  review?: Record<string, AnswerReveal>;
  /** The server rejected the set for good (its error code); it will not be scored. */
  rejected?: string;
  timeLimitSec?: number;
}

/** The fields of a profile edit (saveProfile). */
export type ProfilePatch = Partial<Omit<Profile, 'updatedAt'>>;

export interface StoreUser {
  id: string;
  name: string;
  image: string | null;
  isAnonymous: boolean;
}

export interface StoreState {
  /** False during static rendering and the hydration pass; true once localStorage was read. */
  hydrated: boolean;
  /** "syncing" until the first server round trip ends; "offline" when the API is unreachable. */
  sync: 'idle' | 'syncing' | 'ok' | 'offline';
  user: StoreUser | null;
  features: FeaturesResponse | null;
  profile: Profile | null;
  /**
   * The fields of local profile edits the server has yet to accept (null: none). They are replayed
   * onto the server's profile, so an account a guest moved to keeps the fields not edited here.
   */
  profilePatch: ProfilePatch | null;
  /** Last summary from the server. */
  server: ProgressSummary | null;
  /** Finished sets not yet accepted by the server. */
  pending: AttemptRequest[];
  /** Recent results by attempt ID (results screen, review). */
  results: Record<string, LocalResult>;
  /** Derived: server summary + pending sets. Always present. */
  summary: ProgressSummary;
}

const listeners = new Set<() => void>();

function emptySummary(profile: Profile | null, nowMs: number): ProgressSummary {
  return {
    userId: '',
    profile,
    xp: 0,
    streak: { current: 0, longest: 0, practisedToday: false, atRisk: false },
    today: { day: bangkokDay(nowMs), questions: 0, correct: 0, xp: 0 },
    totals: { questions: 0, correct: 0, seconds: 0, attempts: 0, mocks: 0 },
    units: {},
    topics: [],
    readiness: null,
    recentMocks: [],
    displayName: null,
    nickname: '',
    updatedAt: 0,
  };
}

const INITIAL: StoreState = {
  hydrated: false,
  sync: 'idle',
  user: null,
  features: null,
  profile: null,
  profilePatch: null,
  server: null,
  pending: [],
  results: {},
  summary: emptySummary(null, 0),
};

let state: StoreState = INITIAL;

function emit() {
  for (const l of listeners) l();
}

function setState(patch: Partial<StoreState>) {
  const next = { ...state, ...patch };
  if ('server' in patch || 'pending' in patch || 'results' in patch || 'profile' in patch) {
    next.summary = deriveSummary(next, Date.now());
  }
  state = next;
  persist();
  emit();
}

export function getState(): StoreState {
  return state;
}

/** Subscribe to a slice. The selector must return existing objects or primitives (no new objects). */
export function useStore<T>(selector: (s: StoreState) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => selector(state),
    () => selector(INITIAL),
  );
}

// ---- persistence ------------------------------------------------------------------------------------

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function persist() {
  const ls = storage();
  if (!ls || !state.hydrated) return;
  try {
    if (state.profile) ls.setItem(PROFILE_KEY, JSON.stringify(state.profile));
    else ls.removeItem(PROFILE_KEY);
    ls.setItem(
      STATE_KEY,
      JSON.stringify({
        user: state.user, server: state.server, pending: state.pending, results: state.results, profilePatch: state.profilePatch,
      }),
    );
  } catch {
    // storage full or blocked: the app keeps working for this session
  }
}

function readJson<T>(ls: Storage, key: string): T | null {
  try {
    const raw = ls.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Reads localStorage once on the client. Called from the root layout's first effect. */
export function hydrate() {
  if (state.hydrated) return;
  const ls = storage();
  const saved = ls ? readJson<Partial<StoreState>>(ls, STATE_KEY) : null;
  setState({
    hydrated: true,
    profile: ls ? readJson<Profile>(ls, PROFILE_KEY) : null,
    profilePatch: saved?.profilePatch && typeof saved.profilePatch === 'object' ? saved.profilePatch : null,
    user: saved?.user ?? null,
    server: saved?.server ?? null,
    pending: Array.isArray(saved?.pending) ? saved.pending : [],
    results: saved?.results && typeof saved.results === 'object' ? saved.results : {},
  });
}

// ---- derived summary --------------------------------------------------------------------------------

function deriveSummary(s: StoreState, nowMs: number): ProgressSummary {
  const today = bangkokDay(nowMs);
  const base = s.server ?? emptySummary(s.profile, nowMs);
  let out: ProgressSummary = { ...base, profile: s.profile ?? base.profile };
  if (out.today.day !== today) {
    // The cached summary is from an earlier day: roll "today" and the streak forward.
    const gap = daysBetween(out.today.day, today);
    // Alive only if the cached day was practised and it was yesterday.
    const alive = out.streak.current > 0 && out.streak.practisedToday && gap === 1;
    out = {
      ...out,
      today: { day: today, questions: 0, correct: 0, xp: 0 },
      streak: { ...out.streak, current: alive ? out.streak.current : 0, practisedToday: false, atRisk: alive },
    };
  }
  for (const p of s.pending) {
    const r = s.results[p.id];
    if (r?.score) out = applyResult(out, r, r.score, today);
  }
  return out;
}

function applyResult(sum: ProgressSummary, r: LocalResult, score: AttemptScore, today: string): ProgressSummary {
  const day = bangkokDay(r.finishedAt);
  const topics = new Map<string, TopicStat>(sum.topics.map((t) => [t.topicId, { ...t }]));
  for (const t of score.byTopic) {
    const cur = topics.get(t.topicId) ?? { topicId: t.topicId, subjectId: t.subjectId, attempts: 0, correct: 0 };
    cur.attempts += t.total;
    cur.correct += t.correct;
    topics.set(t.topicId, cur);
  }
  const topicList = [...topics.values()];
  const streak = { ...sum.streak };
  if (day === today && !streak.practisedToday) {
    streak.current = streak.current + 1;
    streak.practisedToday = true;
    streak.atRisk = false;
    streak.longest = Math.max(streak.longest, streak.current);
  }
  const units = { ...sum.units };
  if (r.kind === 'lesson') units[r.setId] = mergeUnitProgress(units[r.setId], r.setId, score.pct);
  const recentMocks =
    r.kind === 'mock'
      ? [toAttemptSummary(r, score), ...sum.recentMocks.filter((m) => m.id !== r.id)].slice(0, 5)
      : sum.recentMocks;
  const exam = getExam(r.examId);
  return {
    ...sum,
    xp: sum.xp + r.xp,
    streak,
    today:
      day === sum.today.day
        ? {
            ...sum.today,
            questions: sum.today.questions + score.total,
            correct: sum.today.correct + score.correct,
            xp: sum.today.xp + r.xp,
          }
        : sum.today,
    totals: {
      questions: sum.totals.questions + score.total,
      correct: sum.totals.correct + score.correct,
      seconds: sum.totals.seconds + r.durationSec,
      attempts: sum.totals.attempts + 1,
      mocks: sum.totals.mocks + (r.kind === 'mock' ? 1 : 0),
    },
    units,
    topics: topicList,
    readiness: computeReadiness(subjectsOf(exam), topicList),
    recentMocks,
  };
}

function toAttemptSummary(r: LocalResult, score: AttemptScore): AttemptSummary {
  return {
    id: r.id,
    kind: r.kind,
    setId: r.setId,
    finishedAt: r.finishedAt,
    day: bangkokDay(r.finishedAt),
    total: score.total,
    correct: score.correct,
    pct: score.pct,
    xp: r.xp,
    durationSec: r.durationSec,
    bySubject: score.bySubject,
    byTopic: score.byTopic,
  };
}

/**
 * A server-scored set (mock exam, placement) as the server scored it: fills in the local result's
 * score, XP, verdict and answer review. Practice results are already scored and stay as they are.
 */
function withServerScore(r: LocalResult, res: RecordAttemptResponse): LocalResult {
  if (r.score || !res.review) return r;
  const answers = res.review.map(({ answerIndex: _a, explanation: _e, ...scored }) => scored);
  const score: AttemptScore = {
    total: res.attempt.total,
    correct: res.attempt.correct,
    answered: answers.filter((a) => a.choice !== null).length,
    pct: res.attempt.pct,
    bySubject: res.attempt.bySubject,
    byTopic: res.attempt.byTopic,
    answers,
  };
  const review: Record<string, AnswerReveal> = {};
  for (const item of res.review) review[item.questionId] = { answerIndex: item.answerIndex, explanation: item.explanation };
  return {
    ...r,
    score,
    xp: res.attempt.xp,
    review,
    ...(r.kind === 'mock' ? { exam: judgeExam(score, subjectsOf(getExam(r.examId))) } : {}),
  };
}

// ---- server sync ------------------------------------------------------------------------------------

/**
 * The server's profile, keeping this device's placement unlocks until the server has caught up:
 * the server derives unlocks from the placement attempt it scored and ignores the client's, and the
 * profile PUT can arrive before that attempt. Unlocks only matter for display here; the server
 * enforces its own when lessons are recorded.
 */
function adopt(server: Profile): Profile {
  const local = state.profile;
  if (!local) return server;
  const unlocked = { ...server.unlocked };
  for (const [k, v] of Object.entries(local.unlocked ?? {})) unlocked[k] = Math.max(unlocked[k] ?? 0, v);
  return { ...server, unlocked, placementPct: server.placementPct ?? local.placementPct };
}

let syncing: Promise<void> | null = null;
let syncAgain = false;

/**
 * Display-name writes started or finished. A summary requested before one of them can carry the
 * old name: keepNewerName keeps the name already in the store instead.
 */
let nameWrites = 0;

function keepNewerName(summary: ProgressSummary, since: number): ProgressSummary {
  if (since === nameWrites || !state.server) return summary;
  return { ...summary, displayName: state.server.displayName, nickname: state.server.nickname };
}

/**
 * Ensures a session (guest if needed), sends pending sets, reconciles the profile, refreshes the
 * summary. A call while a sync is running schedules one more run right after it, so a set recorded
 * mid-sync is sent at once instead of waiting for the next trigger.
 */
export function sync(): Promise<void> {
  if (syncing) {
    syncAgain = true;
    return syncing;
  }
  syncing = doSync().finally(() => {
    syncing = null;
    if (syncAgain) {
      syncAgain = false;
      void sync();
    }
  });
  return syncing;
}

async function ensureSession(): Promise<StoreUser> {
  let me = await api.me();
  if (!me.user) {
    await api.signInAnonymous();
    me = await api.me();
  }
  if (!me.user) throw new Error('no session after guest sign-in');
  const user: StoreUser = {
    id: me.user.id,
    name: me.user.name,
    image: me.user.image ?? null,
    isAnonymous: !!me.user.isAnonymous,
  };
  if (state.user?.id !== user.id) {
    // Another account (Google sign-in, or a new guest after the cookie was lost): drop the
    // previous account's cached summary. Pending sets stay and are saved to this account.
    setState({ user, server: null });
  } else if (JSON.stringify(state.user) !== JSON.stringify(user)) {
    setState({ user });
  }
  return user;
}

async function doSync() {
  if (state.sync !== 'ok') setState({ sync: 'syncing' });
  try {
    await ensureSession();
    if (!state.features) api.features().then((features) => setState({ features }), () => {});
    // A set the server cannot take now (a 5xx) stays queued for the next sync, but does not hold
    // back the profile: an edit is still saved, and the sync then counts as failed.
    let unsent: { error: unknown } | null = null;
    try {
      await flushPending();
    } catch (error) {
      unsent = { error };
    }
    await syncProfile(unsent ? 'offline' : 'ok');
    if (unsent) throw unsent.error;
  } catch (e) {
    console.warn('[bee] sync failed', e);
    // The profile save met a guest being moved to its account: try again soon.
    if (e instanceof ApiError && e.code === 'session_moved') retryAfterMove();
    setState({ sync: 'offline' });
  }
}

/** Refreshes the summary and reconciles the profile, saving an edit the server has yet to accept. */
async function syncProfile(status: 'ok' | 'offline') {
  const userId = state.user?.id;
  const since = nameWrites;
  let server = await api.progress();
  if (state.user?.id !== userId) return;
  const local = state.profile;
  const patch = state.profilePatch;
  const needsSave = local && (patch || !server.profile || server.profile.updatedAt < local.updatedAt);
  if (needsSave) {
    // Only the edited fields go onto the server's profile: after a guest moved to an account, a
    // refused edit (say, the start mode when placement began) must not overwrite what the account
    // has and the learner did not change here (its exam date).
    server = await api.saveProfile(patch && server.profile ? { ...server.profile, ...patch, updatedAt: local.updatedAt } : local);
    if (state.user?.id !== userId) return;
  }
  // A newer local edit may have arrived while the save was in flight. The next sync sends it.
  if (state.profile !== local) {
    setState({ server: keepNewerName(server, since), sync: status });
    return;
  }
  const profile = server.profile && (needsSave || !local || server.profile.updatedAt >= local.updatedAt) ? adopt(server.profile) : local;
  setState({ server: keepNewerName(server, since), profile, profilePatch: null, sync: status });
  if (state.pending.length === 0) resetMoveRetries();
}

let flushing: Promise<void> | null = null;

/**
 * Syncs again a few times while a guest's move to their account finishes (401 session_moved). The
 * delays add up to more than the server's 2-minute fence, so the last try comes after it.
 */
let moveRetries = 0;
let moveRetry: ReturnType<typeof setTimeout> | null = null;
const MOVE_RETRY_MS = [2_000, 5_000, 10_000, 30_000, 60_000, 60_000];

function retryAfterMove() {
  if (moveRetry || moveRetries >= MOVE_RETRY_MS.length) return;
  moveRetry = setTimeout(() => {
    moveRetry = null;
    void sync();
  }, MOVE_RETRY_MS[moveRetries++]);
}

/** A new session or an empty queue: the next move gets its own retries. */
function resetMoveRetries() {
  if (moveRetry) clearTimeout(moveRetry);
  moveRetry = null;
  moveRetries = 0;
}

function flushPending(): Promise<void> {
  if (!flushing) {
    flushing = (async () => {
      for (const attempt of [...state.pending]) {
        try {
          const since = nameWrites;
          const res = await api.recordAttempt(attempt);
          const local = state.results[attempt.id];
          setState({
            server: keepNewerName(res.summary, since),
            pending: state.pending.filter((p) => p.id !== attempt.id),
            ...(local && !local.score ? { results: { ...state.results, [attempt.id]: withServerScore(local, res) } } : {}),
            ...(res.summary.profile && !state.profilePatch ? { profile: adopt(res.summary.profile) } : {}),
          });
          // Only once nothing is queued (here or when a set is rejected below): a set refused during
          // a move (session_moved) keeps its retry.
          if (!state.profilePatch && state.pending.length === 0) resetMoveRetries();
        } catch (e) {
          if (e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)) {
            // The server rejected the set for good (a pack changed, a locked unit): drop it rather
            // than retry forever and block the sets queued after it.
            console.warn('[bee] attempt rejected', attempt.id, e.status, e.code);
            const local = state.results[attempt.id];
            setState({
              pending: state.pending.filter((p) => p.id !== attempt.id),
              ...(local && !local.score ? { results: { ...state.results, [attempt.id]: { ...local, rejected: e.code } } } : {}),
            });
            if (!state.profilePatch && state.pending.length === 0) resetMoveRetries();
            continue;
          }
          if (e instanceof ApiError && e.status === 401) {
            await ensureSession();
            // A guest moving to their Google account refuses sets for a moment: try again soon.
            if (e.code === 'session_moved') retryAfterMove();
            continue; // retried on the next sync
          }
          throw e;
        }
      }
    })().finally(() => {
      flushing = null;
    });
  }
  return flushing;
}

// ---- actions ----------------------------------------------------------------------------------------

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export const DEFAULT_PROFILE: Omit<Profile, 'updatedAt'> = {
  examId: DEFAULT_EXAM_ID,
  examDate: null,
  startMode: 'scratch',
  dailyGoal: 20 as DailyGoal,
  unlocked: {},
  placementPct: null,
};

/**
 * Saves (part of) the profile locally at once and on the server in the background. Until the
 * server accepts it, the edited fields are kept apart (profilePatch) and sent on top of the
 * server's profile.
 */
export function saveProfile(patch: ProfilePatch): Profile {
  const profile: Profile = { ...DEFAULT_PROFILE, ...state.profile, ...patch, updatedAt: Date.now() };
  setState({ profile, profilePatch: { ...state.profilePatch, ...patch } });
  void sync();
  return profile;
}

/**
 * Records a finished set: stores the local result (for the results screen), queues it for the
 * server and starts sending it. Returns immediately. A mock exam or placement quiz is recorded with
 * `score: null`; the server's response fills it in (useStore re-renders the results screen).
 */
export function recordResult(result: LocalResult, answers: AnswerInput[]): void {
  const request: AttemptRequest = {
    id: result.id,
    kind: result.kind,
    examId: result.examId,
    setId: result.setId,
    startedAt: result.startedAt,
    finishedAt: result.finishedAt,
    answers,
  };
  const results = { ...state.results, [result.id]: result };
  const ids = Object.keys(results);
  if (ids.length > MAX_RESULTS) {
    const pendingIds = new Set([...state.pending.map((p) => p.id), result.id]);
    const removable = ids
      .filter((id) => !pendingIds.has(id))
      .sort((a, b) => results[a].finishedAt - results[b].finishedAt);
    for (const id of removable.slice(0, ids.length - MAX_RESULTS)) delete results[id];
  }
  setState({ results, pending: [...state.pending.filter((p) => p.id !== request.id), request] });
  void sync();
}

/** Sends what is queued now (for a "ลองอีกครั้ง" button while a set waits for its score). */
export function retrySync(): Promise<void> {
  return sync();
}

/**
 * Practice feedback for one answer, from the server. Creates the guest session first if this
 * device has none yet (the check is rate-limited per user).
 */
export async function checkAnswer(questionId: string, choice: number): Promise<CheckResponse> {
  try {
    return await api.check(questionId, choice);
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 401) throw e;
    await ensureSession();
    return api.check(questionId, choice);
  }
}

/**
 * Sets the name on the weekly board (null: back to the generated nickname). Needs the network:
 * the server validates the name (length, characters, profanity) and renames the board rows.
 */
export async function setDisplayName(name: string | null): Promise<void> {
  nameWrites++;
  try {
    const res = await api.setDisplayName(name);
    if (state.server) setState({ server: { ...state.server, displayName: res.displayName, nickname: res.nickname } });
    else void sync();
  } catch (e) {
    // The server may have saved the name even though the reply was lost: ask for the summary again
    // (it starts after this write, so keepNewerName lets its name through).
    void sync();
    throw e;
  } finally {
    nameWrites++;
  }
}

export async function reportQuestion(questionId: string, reason: ReportReason, note?: string): Promise<void> {
  await api.report({ questionId, reason, note: note?.trim() || undefined });
}

/** Sends pending sets first (so they are in the guest's account), then goes to Google. */
export async function signInWithGoogle(returnTo = '/me'): Promise<void> {
  await sync();
  const { url } = await api.signInGoogleUrl(returnTo);
  window.location.assign(url);
}

function clearLocal() {
  resetMoveRetries();
  setState({ user: null, server: null, pending: [], results: {}, profile: null, profilePatch: null, sync: 'idle' });
}

export async function signOut(): Promise<void> {
  await api.signOut().catch(() => {});
  clearLocal();
}

/** Erases this account's progress on the server and this device. */
export async function resetProgress(): Promise<void> {
  await api.resetProgress();
  clearLocal();
}

/** Starts syncing in the background and again when the tab comes back or the network returns. */
export function startSync() {
  hydrate();
  void sync();
  if (typeof window === 'undefined') return;
  window.addEventListener('online', () => void sync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void sync();
  });
}
