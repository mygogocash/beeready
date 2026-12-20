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
  type TutorKind,
  type TutorResponse,
  bangkokDay,
  computeReadiness,
  daysBetween,
  judgeExam,
  mergeUnitProgress,
} from '@beeready/shared';
import { useSyncExternalStore } from 'react';

import { beginGoogleLink, completeGoogleLink, forgetAnalyticsIdentity, refreshAnalytics, track } from './analytics';
import { ApiError, api } from './api';
import { DEFAULT_EXAM_ID, getExam, subjectsOf } from './content';
import { REF_KEY } from './ref';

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
  /**
   * The account the set was started in: its completion is tracked for that account only
   * (analytics), and not at all when it is unknown (before a session, or results saved by an older
   * version).
   */
  userId?: string;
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
  const persists = 'user' in patch || 'server' in patch || 'pending' in patch || 'results' in patch || 'profile' in patch;
  if ('server' in patch || 'pending' in patch || 'results' in patch || 'profile' in patch) {
    next.summary = deriveSummary(next, Date.now());
  }
  state = next;
  if (persists) persist();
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
    return typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function persist() {
  const ls = storage();
  if (!ls || !state.hydrated) return;
  // A tab still holding an account deleted in another tab never writes it back over what that tab
  // (or the next account) saved; it drops it before its next sync (settleDeletedAccount).
  if (state.user && wasDeleted(state.user.id)) return;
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
  loadFromStorage();
}

/** The state saved in localStorage (by this tab, or by another tab of this browser). */
function readSavedState(): Partial<StoreState> | null {
  const ls = storage();
  return ls ? readJson<Partial<StoreState>>(ls, STATE_KEY) : null;
}

function mergePendingById(base: AttemptRequest[] | undefined, extra: AttemptRequest[]): AttemptRequest[] {
  const seen = new Set<string>();
  const out: AttemptRequest[] = [];
  for (const list of [Array.isArray(base) ? base : [], extra]) {
    for (const item of list) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

function loadFromStorage() {
  const ls = storage();
  const saved = readSavedState();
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
 * Bumped when this device's data is wiped (account deleted, progress reset, sign-out): a sync or
 * flush started before then drops its results and sends nothing more, so it cannot restore or
 * re-upload erased data (a pre-reset profile the next sync would take for a local edit).
 */
let epoch = 0;
/** True from the start of an account deletion until the learner starts again: no sync runs. */
let syncPaused = false;
/** An account deletion request is in flight. */
let deleting = false;
/** resumeSync() was called while a deletion was in flight: resume once it ends. */
let resumeAfterDelete = false;

/** A guest this page saw sign in to Google (a sign-in this device started): one learner. */
let linked: { guest: string; user: string } | null = null;

/**
 * Whether account `current` may carry on what `owner` started (a mock exam in progress): the same
 * account, or the Google account that guest signed in to on this page.
 */
export function sameLearner(owner: string, current: string | null): boolean {
  return !!current && (current === owner || (linked?.guest === owner && linked.user === current));
}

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
  if (syncPaused) return Promise.resolve();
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
  // A deleted account (here or in another tab): settled before making or adopting another account.
  if (!(await settleDeletedAccount())) throw new Error('deletion_pending');
  const at = epoch;
  let me = await api.me();
  if (deletionUnsettled()) throw new Error('deletion_pending');
  if (!me.user) {
    await api.signInAnonymous();
    me = await api.me();
  }
  if (deletionUnsettled()) throw new Error('deletion_pending');
  if (!me.user) throw new Error('no session after guest sign-in');
  const user: StoreUser = {
    id: me.user.id,
    name: me.user.name,
    image: me.user.image ?? null,
    isAnonymous: !!me.user.isAnonymous,
  };
  if (at !== epoch) return user; // this device was wiped meanwhile: leave the state alone
  if (state.user?.id !== user.id) adoptAccount(state.user, user);
  else if (JSON.stringify(state.user) !== JSON.stringify(user)) {
    setState({ user });
  }
  return user;
}

/** /api/features requests: a response older than one already applied is dropped. */
let featuresAsked = 0;
let featuresAnswered = 0;

/**
 * This tab now holds `next`, the account of the browser's session, instead of `prev`. Unsent sets,
 * cached results and mock exams in progress belong to the account that made them, and go to
 * another account only through an authenticated upgrade: a Google sign-in that this browser
 * started from that guest (markUpgrade). A session that is simply gone (deleted, expired, replaced
 * in another tab) hands nothing to the account that follows, guest or not:
 * - With an upgrade, everything stays and is sent to the new account (the server moves the linked
 *   guest's saved progress), and the guest's mock exams in progress become the new account's.
 * - Otherwise the previous account's sets and results are dropped, and so are its placement unlocks;
 *   exam settings stay, as device preferences. If another tab of this browser has already saved
 *   the new account's state, this tab adopts it.
 * Work done before this device had any account (no `prev`) goes to the first one.
 */
function adoptAccount(prev: StoreUser | null, next: StoreUser) {
  if (!prev) {
    setState({ user: next, server: null });
    return;
  }
  if (prev.isAnonymous && !next.isAnonymous && upgradeStartedFrom(prev.id)) {
    linked = { guest: prev.id, user: next.id };
    reownExamDrafts(prev.id, next.id);
    if (completeGoogleLink(prev.id)) track('google_link_done', {}, { owner: next.id });
    if (persistedUserId() === next.id) {
      const saved = readSavedState();
      const savedResults = saved?.results && typeof saved.results === 'object' ? saved.results : {};
      setState({
        user: next,
        server: saved?.server ?? null,
        pending: mergePendingById(saved?.pending, state.pending),
        results: { ...savedResults, ...state.results },
      });
      return;
    }
    setState({ user: next, server: null });
    return;
  }
  if (persistedUserId() === next.id) {
    loadFromStorage();
    setState({ user: next });
    return;
  }
  setState({ user: next, server: null, pending: [], results: {}, profile: deviceSettings(state.profile) });
}

/** The exam settings of a profile, without the placement result and unlocks of its account. */
function deviceSettings(profile: Profile | null): Profile | null {
  return profile && { ...profile, unlocked: {}, placementPct: null };
}

/** Gives `to` the mock exams in progress (bee.exam.*) that `from` started. */
function reownExamDrafts(from: string, to: string) {
  const ls = storage();
  if (!ls) return;
  try {
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (!key?.startsWith('bee.exam.')) continue;
      const draft = readJson<{ owner?: unknown; analyticsOwner?: unknown }>(ls, key);
      if (draft?.owner === from) {
        const analyticsOwner = typeof draft.analyticsOwner === 'string' || draft.analyticsOwner === null ? draft.analyticsOwner : draft.owner;
        ls.setItem(key, JSON.stringify({ ...draft, owner: to, analyticsOwner }));
      }
    }
  } catch {
    // storage blocked: there are no drafts either
  }
}

/**
 * Guests from which this browser started a Google sign-in in the last hour (a short fingerprint
 * each, not the ID): the account that sign-in returns with takes over their unsent work
 * (adoptAccount). Every tab of the browser reads them, so a tab that still shows the guest hands
 * its work over too.
 */
const UPGRADE_KEY = 'bee.upgrade.v1';
const UPGRADE_KEEP_MS = 60 * 60_000;

function upgradeMarks(): { id: string; at: number }[] {
  const ls = storage();
  const marks = ls ? readJson<{ id: string; at: number }[]>(ls, UPGRADE_KEY) : null;
  const since = Date.now() - UPGRADE_KEEP_MS;
  return Array.isArray(marks) ? marks.filter((m) => typeof m?.id === 'string' && typeof m.at === 'number' && m.at > since) : [];
}

function markUpgrade(guestId: string) {
  const id = fingerprint(guestId);
  try {
    storage()?.setItem(UPGRADE_KEY, JSON.stringify([...upgradeMarks().filter((m) => m.id !== id), { id, at: Date.now() }].slice(-5)));
  } catch {
    // storage blocked: the guest's unsent work stays with the guest
  }
}

function upgradeStartedFrom(guestId: string): boolean {
  const id = fingerprint(guestId);
  return upgradeMarks().some((m) => m.id === id);
}

async function doSync() {
  let at = epoch;
  const current = () => at === epoch;
  try {
    // Settled first: before this sync takes its epoch (a wipe done here is its starting point, so
    // the sync goes on for the account that follows) and before anything is saved for this tab.
    if (!(await settleDeletedAccount())) {
      setState({ sync: 'offline' });
      retrySyncLater();
      return;
    }
    at = epoch;
    if (state.sync !== 'ok') setState({ sync: 'syncing' });
    await ensureSession();
    if (!current()) return;
    // Every sync (focus, online), so a page left open follows a change of settings, e.g. PostHog
    // being turned off for this environment. Only the latest request counts.
    const asked = ++featuresAsked;
    api.features().then(
      (features) => {
        if (asked > featuresAnswered && JSON.stringify(features) !== JSON.stringify(state.features)) setState({ features });
        featuresAnswered = Math.max(featuresAnswered, asked);
      },
      () => {},
    );
    // A set the server cannot take now (a 5xx) stays queued for the next sync, but does not hold
    // back the profile: an edit is still saved, and the sync then counts as failed.
    let unsent: { error: unknown } | null = null;
    try {
      await flushPending();
    } catch (error) {
      unsent = { error };
    }
    if (!current()) return;
    await syncProfile(current, unsent ? 'offline' : 'ok');
    if (unsent) throw unsent.error;
  } catch (e) {
    if (!current()) return;
    console.warn('[bee] sync failed', e);
    // The profile save met a guest being moved to its account: try again soon.
    if (e instanceof ApiError && e.code === 'session_moved') retryAfterMove();
    setState({ sync: 'offline' });
    if (deletionUnsettled()) retrySyncLater();
  }
}

/**
 * Refreshes the summary and reconciles the profile, saving an edit the server has yet to accept.
 * `current` turns false once this device was wiped (account deleted): nothing more is kept then.
 */
async function syncProfile(current: () => boolean, status: 'ok' | 'offline') {
  const userId = state.user?.id;
  const since = nameWrites;
  let server = await api.progress();
  if (!current() || state.user?.id !== userId) return;
  const local = state.profile;
  const patch = state.profilePatch;
  // While this account's deletion is unsettled, an edit stays on this device (see saveProfile).
  const needsSave = !deletionUnsettled() && local && (patch || !server.profile || server.profile.updatedAt < local.updatedAt);
  if (needsSave) {
    // Only the edited fields go onto the server's profile: after a guest moved to an account, a
    // refused edit (say, the start mode when placement began) must not overwrite what the account
    // has and the learner did not change here (its exam date).
    server = await api.saveProfile(patch && server.profile ? { ...server.profile, ...patch, updatedAt: local.updatedAt } : local);
    if (!current() || state.user?.id !== userId) return;
  }
  // A newer local edit may have arrived while the save was in flight, or an edit was not sent: the
  // next sync sends it.
  if (state.profile !== local || (patch && !needsSave)) {
    setState({ server: keepNewerName(server, since), sync: status });
    return;
  }
  const profile = server.profile && (needsSave || !local || server.profile.updatedAt >= local.updatedAt) ? adopt(server.profile) : local;
  setState({ server: keepNewerName(server, since), profile, profilePatch: null, sync: status });
  if (state.pending.length === 0) resetMoveRetries();
}

let flushing: Promise<{ rejected: number }> | null = null;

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

function flushPending(opts?: { createSession?: boolean }): Promise<{ rejected: number }> {
  if (!flushing) {
    const at = epoch;
    const createSession = opts?.createSession !== false;
    flushing = (async () => {
      let rejected = 0;
      for (const attempt of [...state.pending]) {
        if (at !== epoch || deletionUnsettled()) return { rejected };
        // Dropped from the queue meanwhile (another account took over): do not send it.
        if (!state.pending.some((p) => p.id === attempt.id)) continue;
        try {
          const since = nameWrites;
          const res = await api.recordAttempt(attempt);
          if (at !== epoch) return { rejected };
          const local = state.results[attempt.id];
          if (local && !local.score && res.review) trackServerScored(local, res);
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
          if (at !== epoch) return { rejected };
          if (e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)) {
            // The server rejected the set for good (a pack changed, a locked unit): drop it rather
            // than retry forever and block the sets queued after it.
            console.warn('[bee] attempt rejected', attempt.id, e.status, e.code);
            rejected += 1;
            const local = state.results[attempt.id];
            setState({
              pending: state.pending.filter((p) => p.id !== attempt.id),
              ...(local ? { results: { ...state.results, [attempt.id]: { ...local, rejected: e.code } } } : {}),
            });
            if (!state.profilePatch && state.pending.length === 0) resetMoveRetries();
            continue;
          }
          if (e instanceof ApiError && e.status === 401) {
            if (!createSession) throw e;
            await ensureSession();
            // A guest moving to their Google account refuses sets for a moment: try again soon.
            if (e.code === 'session_moved') retryAfterMove();
            continue; // retried on the next sync
          }
          throw e;
        }
      }
      return { rejected };
    })().finally(() => {
      flushing = null;
    });
  }
  return flushing;
}

/**
 * Mock exams and placement: tracked once, when the server's score arrives, for the account the set
 * was made in (a set saved after a session change still belongs to the learner who took it).
 */
function trackServerScored(local: LocalResult, res: RecordAttemptResponse) {
  if (!local.userId) return; // whose set it was is unknown: not counted for anyone
  const { attempt } = res;
  const opts = { owner: local.userId };
  if (local.kind === 'placement') {
    track('placement_done', { score: attempt.pct, correct: attempt.correct, total: attempt.total }, opts);
  } else if (local.kind === 'mock') {
    const scored = withServerScore(local, res);
    track(
      'mock_submit',
      {
        mock: local.setId,
        score: attempt.pct,
        passed: !!scored.exam?.passed,
        answered: scored.score?.answered ?? 0,
        total: attempt.total,
      },
      opts,
    );
  }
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
  // While this account's deletion is under way or unsettled, the edit stays on this device: the
  // session may by now be another account's. The next sync that may run uploads it.
  if (syncPaused || deletionUnsettled()) return profile;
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
  // Practice sets are already scored (each answer was checked by the server).
  // For the account the set was started in (not one that took over the session meanwhile).
  if (result.score && result.userId && (result.kind === 'lesson' || result.kind === 'drill')) {
    track(
      'lesson_done',
      {
        kind: result.kind,
        unit: result.setId,
        score: result.score.pct,
        correct: result.score.correct,
        total: result.score.total,
        duration_sec: result.durationSec,
      },
      { owner: result.userId },
    );
  }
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
  const at = epoch;
  const userId = state.user?.id;
  nameWrites++;
  try {
    const res = await api.setDisplayName(name);
    // An answer that arrives after this device was wiped (account deleted) or moved on to another
    // account is dropped.
    if (at !== epoch || state.user?.id !== userId) return;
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

export async function reportQuestion(
  questionId: string,
  reason: ReportReason,
  note?: string,
  tutorKind?: TutorKind,
): Promise<void> {
  const res = await api.report({ questionId, reason, note: note?.trim() || undefined, tutorKind });
  // The note is free text: it never goes to analytics. Validate attribution against the Worker's owner.
  if (res.userId) track('report_question', { question: questionId, reason }, { owner: res.userId });
}

/**
 * Tutor texts already fetched in this tab, by question and kind. A text is the same for every
 * learner, so reopening it (or the same question in a later review) costs no request.
 */
const tutorTexts = new Map<string, Promise<string>>();

/**
 * The AI tutor's text ("อธิบายเพิ่ม" / "ยกตัวอย่าง") for a question whose answer this user has seen.
 * `choice` is the practice answer that was checked: if the server has no record of that check
 * (the browser may answer a check from its cache for an hour), it is checked again, once.
 */
export function askTutor(questionId: string, kind: TutorKind, choice?: number | null): Promise<string> {
  const key = `${questionId}:${kind}`;
  let text = tutorTexts.get(key);
  if (!text) {
    text = fetchTutor(questionId, kind, choice).then((r) => r.text);
    tutorTexts.set(key, text);
    text.catch(() => tutorTexts.delete(key));
  }
  return text;
}

async function fetchTutor(questionId: string, kind: TutorKind, choice?: number | null): Promise<TutorResponse> {
  // Each recovery runs at most once, in any order: a lost session can come back as a new guest
  // who has no record of the check yet, so a 403 after the session retry is recovered too, and a
  // 401 from the re-check gets the session retry before the re-check runs again.
  let sessionRetried = false;
  let checkRetried = false;
  let recheck = false;
  for (;;) {
    try {
      if (recheck) {
        await api.check(questionId, choice!, { reload: true });
        recheck = false;
      }
      return await api.tutor(questionId, kind);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.status === 401 && !sessionRetried) {
        sessionRetried = true;
        await ensureSession();
      } else if (e.status === 403 && e.code === 'answer_not_checked' && typeof choice === 'number' && !checkRetried) {
        checkRetried = true;
        recheck = true;
      } else {
        throw e;
      }
    }
  }
}

/**
 * Sends pending sets first (so they are in the guest's account), then goes to Google. A guest's
 * sign-in is noted (markUpgrade): what is still unsent then follows the guest to the Google account.
 */
export async function signInWithGoogle(returnTo = '/me'): Promise<void> {
  track('google_link_start', {}, { now: true });
  await sync();
  const guest = state.user;
  if (guest?.isAnonymous) markUpgrade(guest.id);
  const { url } = await api.signInGoogleUrl(returnTo);
  if (guest?.isAnonymous) beginGoogleLink(guest.id);
  if (typeof window !== 'undefined' && typeof window.location?.assign === 'function') window.location.assign(url);
}

/** Erases this device's account data; answers to requests already on their way are dropped. */
function clearLocal() {
  epoch += 1;
  linked = null;
  resetMoveRetries();
  setState({ user: null, server: null, pending: [], results: {}, profile: null, profilePatch: null, sync: 'idle' });
}

/**
 * Signs out on the server, then clears this device. When the server refuses or cannot be reached
 * (offline, maintenance), this throws and nothing is cleared: the session would still be valid.
 */
export async function signOut(): Promise<void> {
  await api.signOut();
  forgetAnalyticsIdentity();
  clearLocal();
}

/** Erases this account's progress on the server and this device. */
export async function resetProgress(): Promise<void> {
  try {
    await api.resetProgress();
  } catch (e) {
    // The response may be lost after the server erased everything, analytics seed included: ask for
    // the ID again (it is the same one if nothing changed).
    forgetAnalyticsIdentity();
    refreshAnalytics();
    throw e;
  }
  forgetAnalyticsIdentity();
  clearLocal();
  // The session is still valid: pick the (now empty) account up again at once, so the analytics ID
  // is back before the learner finishes onboarding. A sync already on its way started before the
  // erase: its answers are dropped (clearLocal bumps the epoch), and this one follows it.
  void sync();
}

/**
 * Deletes the account `userId` (the one the learner confirmed) and all its data on the server
 * (POST /api/account/delete), then this device's copy: the browser ends up as on a first visit.
 * - If the store's account is no longer `userId`, nothing is sent (409); the server refuses too if
 *   the browser's session is someone else's by now.
 * - Syncing stops first (a running sync finishes) and stays off until resumeSync(), and syncs
 *   started before the wipe drop their results, so nothing restores or re-uploads deleted data.
 * - One request ID per account until a definite answer, kept in localStorage: a retry (the
 *   automatic one after a dropped connection, the learner pressing again, or after a reload) is
 *   answered from the first request's receipt if that one went through.
 * - `kru`: called from the ครูผู้ช่วย Profile, where the account is the /kru session (useKruMe).
 * Returns whether the server erased the progress store at once (otherwise its hourly job does).
 */
export function deleteAccount(confirm: string, userId: string, opts?: { kru?: boolean }): Promise<{ progressErased: boolean }> {
  // One deletion at a time: a second call for the same account while one is in flight gets the
  // same answer. One for another account (signed in since) is refused: it may try again once the
  // first one settles, and never gets the first account's answer.
  if (deletionInFlight && deletionInFlight.userId !== userId) return Promise.reject(new ApiError(409, 'account_changed'));
  if (!deletionInFlight) {
    const promise = runDeletion(confirm, userId, !!opts?.kru).finally(() => {
      if (deletionInFlight?.promise === promise) deletionInFlight = null;
    });
    deletionInFlight = { userId, promise };
  }
  return deletionInFlight.promise;
}

let deletionInFlight: { userId: string; promise: Promise<{ progressErased: boolean }> } | null = null;

async function runDeletion(confirm: string, userId: string, kru: boolean): Promise<{ progressErased: boolean }> {
  // The /kru pages don't run this store's sync (their account comes from useKruMe), so there the
  // check is the server's alone: it refuses when the browser's session is not `userId`.
  if (!kru && state.user?.id !== userId) throw new ApiError(409, 'account_changed');
  syncPaused = true;
  deleting = true;
  let done = false;
  try {
    await syncing?.catch(() => {});
    await flushing?.catch(() => {});
    const at = epoch;
    const requestId = pendingDeletionId(userId);
    const body = { confirm, userId, requestId };
    const send = async () => {
      touchPendingDeletion(requestId);
      try {
        return await api.deleteAccount(body);
      } catch (e) {
        // A refusal of this send (including account_changed) says nothing about an earlier
        // send with this request ID. Keep it until receipt settlement.
        touchPendingDeletion(requestId);
        // The ครูผู้ช่วย pages check the receipt on their own (no guest session, ever); other
        // pages leave it to the sync loop.
        if (kru) settleKruDeletions();
        else retrySyncLater();
        throw e;
      }
    };
    let res;
    try {
      res = await send();
    } catch (e) {
      if (e instanceof ApiError) throw e;
      try {
        res = await send(); // no answer at all: once more, with the same request ID
      } catch (e2) {
        // The first send may have gone through: a refusal of this retry (say account_changed, if
        // another account is active by now) does not say nothing was deleted. The outcome is
        // unknown until the receipt check settles it, so it is not reported as a refusal.
        throw e2 instanceof ApiError && e2.status < 500 ? new Error('deletion_outcome_unknown') : e2;
      }
    }
    finishDeletion(userId, at);
    done = true;
    return { progressErased: res.progressErased };
  } finally {
    deleting = false;
    if (!done || resumeAfterDelete) syncPaused = false;
    resumeAfterDelete = false;
  }
}

/**
 * This device's side of a finished deletion of `userId`: everything of that account goes, and syncs
 * started before drop their results (epoch). Once per deletion: nothing happens if the device was
 * already wiped since `at`. If another tab of this browser has meanwhile saved another account's
 * state in the shared storage, that state is kept and this tab adopts it instead. Either way, the
 * deletion is noted for the browser's other tabs (markDeleted).
 */
function finishDeletion(userId: string, at: number) {
  if (at !== epoch) return; // its request ID stays: the next settlement retires it from the receipt
  dropAccount(userId);
}

/** Drops `userId`'s state from this tab and from this browser's storage (see finishDeletion). */
function dropAccount(userId: string) {
  epoch += 1;
  linked = null;
  // An account boundary for analytics too: nothing more is sent under the deleted account's ID.
  forgetAnalyticsIdentity();
  markDeleted(userId);
  // The whole device is wiped only when the account stored here is the one deleted. Otherwise
  // (another account's state is stored, or none, e.g. a ครูผู้ช่วย deletion on a browser whose
  // ก.พ. learner signed out) only what is this account's goes: another learner's mock draft or
  // handwriting stays, since this deletion has no say over it.
  // (Storage blocked: the account this tab holds in memory decides.)
  if ((persistedUserId() ?? state.user?.id) !== userId) {
    removeExamDrafts(userId);
    removeKruInk(userId);
    if (persistedUserId()) loadFromStorage();
  } else {
    clearLocal();
    wipeDeviceData(userId);
  }
  // With storage full, the first mark may not have been written: try again now that the wipe made
  // room, so open lesson tabs (ink.web.tsx checks wasDeleted) stop writing this learner's ink.
  if (!markStored(userId)) markDeleted(userId);
  // Retire the request only once the mark is stored; otherwise the next settle check (which also
  // finds this account deleted) cleans up and tries the mark again.
  if (markStored(userId)) removePendingDeletionsOf(userId);
  else retryMarkLater(userId);
}

/**
 * Last resort when storage holds neither the mark nor the request (full, nothing left to free):
 * this tab keeps trying to store the mark while it stays open, so other tabs learn of it as soon as
 * there is room, even without BroadcastChannel.
 */
const markRetries = new Set<string>();
let markTimer: ReturnType<typeof setInterval> | null = null;
function retryMarkLater(userId: string) {
  markRetries.add(userId);
  if (markTimer || typeof setInterval === 'undefined') return;
  markTimer = setInterval(() => {
    for (const id of markRetries) {
      markDeleted(id);
      if (markStored(id)) {
        markRetries.delete(id);
        // Anything an open tab wrote for this learner before the mark landed goes too.
        removeExamDrafts(id);
        removeKruInk(id);
        removePendingDeletionsOf(id);
      }
    }
    if (!markRetries.size && markTimer) {
      clearInterval(markTimer);
      markTimer = null;
    }
  }, 10_000);
}

/**
 * Removes the mock exams in progress (bee.exam.*) that `userId` started, or whose account is not
 * known, and keeps those of other accounts.
 */
function removeExamDrafts(userId: string) {
  const ls = storage();
  if (!ls) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (!key?.startsWith('bee.exam.')) continue;
      const owner = readJson<{ owner?: unknown }>(ls, key)?.owner;
      if (!owner || owner === userId) keys.push(key);
    }
    for (const key of keys) ls.removeItem(key);
  } catch {
    // storage blocked: nothing to remove
  }
}

/** Where the lesson handwriting of the ครูผู้ช่วย pages is kept (components/kru/ink.web.tsx). */
export const KRU_INK_PREFIX = 'bee.kru-ink.';
/** Test answers not yet confirmed by the server, per learner and attempt (see kru/attempt.tsx). */
export const KRU_UNSAVED_PREFIX = 'bee.kru-unsaved.';
/** Portfolio checklist ticks and notes, kept per learner on this device (see lib/kru-portfolio.ts). */
export const KRU_PORTFOLIO_PREFIX = 'bee.kru-portfolio.';
/** Legacy portfolio key format (migrated and removed by lib/kru-portfolio.ts). */
const LEGACY_KRU_PORTFOLIO_PREFIX = 'kru-portfolio:';
/** Device-only ครูผู้ช่วย data kept per learner: `${prefix}${userId}` or `${prefix}${userId}.…`. */
const KRU_USER_PREFIXES = [KRU_INK_PREFIX, KRU_UNSAVED_PREFIX, KRU_PORTFOLIO_PREFIX];

const isKruUserKey = (key: string, prefix: string, userId: string) => key === `${prefix}${userId}` || key.startsWith(`${prefix}${userId}.`);

/** Removes `userId`'s ครูผู้ช่วย handwriting, portfolio notes, and unsaved answers from this browser and keeps other learners'. */
function removeKruInk(userId: string) {
  const ls = storage();
  if (!ls) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (key && (KRU_USER_PREFIXES.some((p) => isKruUserKey(key, p, userId)) || key === `${LEGACY_KRU_PORTFOLIO_PREFIX}${userId}`)) {
        keys.push(key);
      }
    }
    for (const key of keys) ls.removeItem(key);
  } catch {
    // storage blocked: nothing to remove
  }
  removeKruSession(userId);
}

/** Per-tab ครูผู้ช่วย records in sessionStorage (`${prefix}${userId}.…`), e.g. a pending restart. */
export const KRU_SESSION_PREFIXES = ['bee.kru-restart.'];

/** Removes `userId`'s records from this tab's sessionStorage (other tabs drop theirs on their own deletion notice). */
function removeKruSession(userId: string) {
  try {
    const ss = typeof sessionStorage === 'undefined' ? null : sessionStorage;
    if (!ss) return;
    const own = KRU_SESSION_PREFIXES.map((p) => `${p}${userId}.`);
    const keys: string[] = [];
    for (let i = 0; i < ss.length; i++) {
      const key = ss.key(i);
      if (key && own.some((o) => key.startsWith(o))) keys.push(key);
    }
    for (const key of keys) ss.removeItem(key);
  } catch {
    // storage blocked: nothing to remove
  }
}

/** The account whose state this browser's storage holds (any tab may have written it last). */
function persistedUserId(): string | undefined {
  const ls = storage();
  return (ls ? readJson<{ user?: { id?: string } | null }>(ls, STATE_KEY)?.user?.id : undefined) || undefined;
}

/**
 * Before this tab syncs, makes or adopts an account: settles what it holds of a deleted account.
 * - Another tab of this browser deleted this tab's account (markDeleted): drop it here too, so its
 *   unsent sets are never uploaded to the next account.
 * - A deletion whose answer never arrived (its request ID is still in localStorage): ask the
 *   server whether it went through. If it did, the answer also expires this browser's stale session
 *   cookies (the server checks, in that request, that they hold no live session), and the account
 *   is dropped as after a normal deletion. If it did not, the request ID is kept until the request
 *   can no longer commit, whatever account this tab shows meanwhile.
 * Returns false while the outcome is unknown and this tab holds the account in question: nothing
 * may be created, adopted or uploaded then (the sync tries again shortly). Throws when the server
 * cannot be asked, with the same effect.
 */
async function settleDeletedAccount(): Promise<boolean> {
  if (deleting) return true;
  const id = state.user?.id;
  if (id && wasDeleted(id)) {
    dropAccount(id);
    return true;
  }
  // One entry per delete request: another account's deletion (another tab) never replaces this one.
  for (const saved of readPendingDeletions()) {
    const outcome = await api.deletionStatus(saved.requestId);
    if (outcome) {
      // It went through: drop the account here if this tab still holds it, and mark it for the
      // browser's other tabs either way.
      if (state.user?.id === saved.userId) dropAccount(saved.userId);
      else {
        markDeleted(saved.userId);
        removeExamDrafts(saved.userId);
        removeKruInk(saved.userId);
        // With storage full the first mark may not have stuck: try again now that the clean-up made
        // room, and keep the receipt (for the next check) until it does, so open tabs stop writing.
        if (!markStored(saved.userId)) markDeleted(saved.userId);
        if (markStored(saved.userId)) removePendingDeletion(saved, true);
        else retryMarkLater(saved.userId);
      }
      continue;
    }
    // No receipt yet. A retry (here or in another tab) may have sent it again meanwhile: read the
    // entry again, and retire it only if nothing was sent since the wait began.
    if (Date.now() - saved.at > PENDING_DELETION_GRACE_MS) removePendingDeletion(saved);
  }
  const currentUserId = state.user?.id;
  return !readPendingDeletions().some((p) => !currentUserId || p.userId === currentUserId);
}

/** This tab's account has a deletion under way, unsettled or done elsewhere. */
function deletionUnsettled(): boolean {
  const id = state.user?.id;
  return (!!id && wasDeleted(id)) || readPendingDeletions().some((p) => !id || p.userId === id);
}

/**
 * For the ครูผู้ช่วย pages, which don't run the sync loop: check the deletion receipts this browser
 * holds once, so a deletion that finished while no tab heard back still clears its device data.
 */
export function settleKruDeletions(): void {
  kruWatching = true;
  if (kruSettleTimer) return;
  if (!readPendingDeletions().length) {
    // Nothing pending (any more, e.g. another tab retired the receipt): held-back writes may go ahead.
    notifyKruWrites();
    return;
  }
  // Load the saved account first, so a confirmed deletion of it wipes this device as on other pages.
  hydrate();
  void settleDeletedAccount()
    .catch(() => undefined)
    .finally(() => {
      // Writes held back while the outcome was unknown may go ahead now (or stay blocked for good).
      notifyKruWrites();
      // A receipt not yet final (inside the grace window) or a failed check: ask again later, so
      // the page does not stay blocked for the rest of the visit. Never starts the guest sync loop.
      if (readPendingDeletions().length && typeof setTimeout !== 'undefined') {
        kruSettleTimer = setTimeout(() => {
          kruSettleTimer = null;
          settleKruDeletions();
        }, 30_000);
      }
    });
}
let kruSettleTimer: ReturnType<typeof setTimeout> | null = null;
const kruWriteListeners = new Set<() => void>();
function notifyKruWrites() {
  for (const fn of kruWriteListeners) fn();
}

/** Calls `fn` after each deletion check of the ครูผู้ช่วย pages, so held-back writes can resume. */
export function onKruWritesChange(fn: () => void): () => void {
  kruWriteListeners.add(fn);
  return () => {
    kruWriteListeners.delete(fn);
  };
}

/** ครูผู้ช่วย device writes for `userId` stop once a deletion was asked for, settled or not. */
export function kruWritesBlocked(userId: string): boolean {
  return wasDeleted(userId) || readPendingDeletions().some((p) => p.userId === userId);
}

/** For the exam screen: whether `userId` was deleted in this browser (another tab included). */
export function accountGone(userId: string): boolean {
  return wasDeleted(userId);
}

let retryTimer: ReturnType<typeof setTimeout> | null = null;

/** One more sync in a while (a deletion's outcome is not known yet). */
function retrySyncLater() {
  if (retryTimer || typeof setTimeout === 'undefined') return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void sync();
  }, 30_000);
}

/**
 * How long a delete request without an answer might still commit: its Worker's single D1 batch
 * ends within seconds, or is cancelled with the request. Until then a "no such deletion" answer is
 * not final, and the request ID is kept to ask again on the next sync.
 */
const PENDING_DELETION_GRACE_MS = 5 * 60_000;

interface PendingDeletion {
  userId: string;
  requestId: string;
  /** When the latest try was sent or ended: the grace period counts from there. */
  at: number;
}

/** Delete requests still waiting for a definite answer, one entry per request. */
function readPendingDeletions(): PendingDeletion[] {
  const ls = storage();
  if (!ls) return [];
  try {
    const entries = new Map<string, PendingDeletion>();
    const legacy = readPendingDeletion(ls, LEGACY_PENDING_DELETION_KEY);
    if (legacy) entries.set(legacy.requestId, legacy);
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (!key?.startsWith(PENDING_DELETION_PREFIX)) continue;
      const saved = readPendingDeletion(ls, key);
      if (saved) entries.set(saved.requestId, saved);
    }
    return [...entries.values()];
  } catch {
    return [];
  }
}

function readPendingDeletion(ls: Storage, key: string): PendingDeletion | null {
  const saved = readJson<Partial<PendingDeletion>>(ls, key);
  if (typeof saved?.userId !== 'string' || typeof saved.requestId !== 'string') return null;
  return { userId: saved.userId, requestId: saved.requestId, at: typeof saved.at === 'number' ? saved.at : 0 };
}

function writePendingDeletion(saved: PendingDeletion) {
  try {
    storage()?.setItem(PENDING_DELETION_PREFIX + saved.requestId, JSON.stringify(saved));
  } catch {
    // storage blocked: retries within this page still reuse the ID via the same call's body
  }
}

const LEGACY_PENDING_DELETION_KEY = 'bee.delete.pending';
const PENDING_DELETION_PREFIX = 'bee.delete.pending.';

/** The request ID of this account's unanswered deletion, or a new one; its time is now. */
function pendingDeletionId(userId: string): string {
  const requestId = readPendingDeletions().find((p) => p.userId === userId)?.requestId ?? randomHex(16);
  writePendingDeletion({ userId, requestId, at: Date.now() });
  return requestId;
}

function touchPendingDeletion(requestId: string) {
  const saved = readPendingDeletions().find((p) => p.requestId === requestId);
  if (saved) writePendingDeletion({ ...saved, at: Date.now() });
}

/** Retires one request. A negative receipt can only retire the exact observation it checked. */
function removePendingDeletion(saved: PendingDeletion, confirmed = false) {
  const ls = storage();
  if (!ls) return;
  try {
    const key = PENDING_DELETION_PREFIX + saved.requestId;
    const current = readPendingDeletion(ls, key) ?? readPendingDeletion(ls, LEGACY_PENDING_DELETION_KEY);
    if (current?.requestId !== saved.requestId || current.userId !== saved.userId || (!confirmed && current.at !== saved.at)) return;
    ls.removeItem(key);
    if (readPendingDeletion(ls, LEGACY_PENDING_DELETION_KEY)?.requestId === saved.requestId) {
      ls.removeItem(LEGACY_PENDING_DELETION_KEY);
    }
  } catch {
    // storage blocked
  }
}

function removePendingDeletionsOf(userId: string) {
  for (const saved of readPendingDeletions()) {
    if (saved.userId === userId) removePendingDeletion(saved, true);
  }
}

/**
 * Accounts deleted in this browser in the last 7 days, for its other open tabs: a tab still showing
 * one drops it before its next sync. Only a short fingerprint of each account ID is kept, not the ID.
 */
const DELETED_KEY = 'bee.deleted.v1';
const DELETED_KEEP_MS = 7 * 86_400_000;

function deletedMarks(): { id: string; at: number }[] {
  const ls = storage();
  const marks = ls ? readJson<{ id: string; at: number }[]>(ls, DELETED_KEY) : null;
  const since = Date.now() - DELETED_KEEP_MS;
  return Array.isArray(marks) ? marks.filter((m) => typeof m?.id === 'string' && typeof m.at === 'number' && m.at > since) : [];
}

/**
 * Deletions this tab knows of, also told to the browser's other open tabs right away: with
 * storage full the stored mark below can fail, and a tab still open must stop writing anyway.
 */
const deletedHere = new Set<string>();
const deletedChannel: BroadcastChannel | null = (() => {
  try {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
    const ch = new BroadcastChannel('bee.deleted');
    ch.onmessage = (e: MessageEvent) => {
      if (typeof e.data === 'string') deletedHere.add(e.data);
      notifyDeleted();
    };
    return ch;
  } catch {
    return null;
  }
})();

/** Told whenever this browser learns of a deletion (this tab, another tab, or stored marks). */
const deletionListeners = new Set<() => void>();
function notifyDeleted() {
  for (const fn of deletionListeners) fn();
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key === DELETED_KEY) notifyDeleted();
    // A deletion started in another tab: an open ครูผู้ช่วย page checks its receipt too, in case
    // that tab closes before it hears back (settleKruDeletions does nothing when none is pending).
    // A receipt removed elsewhere (settled or retired): writes held for it are re-checked; each
    // listener still asks kruWritesBlocked, so a confirmed deletion keeps blocking.
    if (kruWatching && e.key?.startsWith(PENDING_DELETION_PREFIX)) {
      if (e.newValue) settleKruDeletions();
      else notifyKruWrites();
    }
  });
}
let kruWatching = false;

/** For open ครูผู้ช่วย pages: call `fn` when a deletion becomes known, to drop what they show. */
export function onAccountDeleted(fn: () => void): () => void {
  deletionListeners.add(fn);
  return () => {
    deletionListeners.delete(fn);
  };
}

function markDeleted(userId: string) {
  const id = fingerprint(userId);
  deletedHere.add(id);
  notifyDeleted();
  try {
    deletedChannel?.postMessage(id);
  } catch {
    // no channel: the stored mark is the only signal
  }
  const marks = [...deletedMarks().filter((m) => m.id !== id), { id, at: Date.now() }].slice(-20);
  try {
    storage()?.setItem(DELETED_KEY, JSON.stringify(marks));
  } catch {
    // storage blocked: other tabs could not read it either
  }
}

/** The deletion mark of `userId` is in storage (every tab, now and after a reload, can read it). */
function markStored(userId: string): boolean {
  const id = fingerprint(userId);
  return deletedMarks().some((m) => m.id === id);
}

/** True when this browser saw `userId`'s account deleted (any tab): its data must not be written again. */
export function wasDeleted(userId: string): boolean {
  const id = fingerprint(userId);
  return deletedHere.has(id) || deletedMarks().some((m) => m.id === id);
}

/** A short, one-way fingerprint (cyrb53) of an account ID: enough to recognise it, not to recover it. */
function fingerprint(value: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < value.length; i++) {
    const ch = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** `bytes` random bytes as hex (crypto.getRandomValues works outside secure contexts too). */
function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Syncing on again after an account deletion: the learner starts afresh (a new guest), or left the
 * account screen. While the deletion request is still in flight, it resumes when that ends.
 */
export function resumeSync() {
  if (deleting) {
    resumeAfterDelete = true;
    return;
  }
  syncPaused = false;
}

/**
 * Removes every BeeReady key (bee.*) from this browser's storage: the store, mock exams in progress,
 * hints. The marks of deleted accounts stay (they hold no account data), and so do delete requests
 * still waiting for an answer (dropAccount retires this account's own).
 */
function wipeDeviceData(userId: string) {
  const ls = storage();
  if (!ls) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      // ครูผู้ช่วย handwriting, unsaved answers, and portfolio notes are kept per learner: other
      // learners' stay, since they may be their only copy.
      if (key && KRU_USER_PREFIXES.some((p) => key.startsWith(p) && !isKruUserKey(key, p, userId))) continue;
      if (key === `${LEGACY_KRU_PORTFOLIO_PREFIX}${userId}` || key === REF_KEY) {
        keys.push(key);
        continue;
      }
      if (key?.startsWith('bee.') && key !== DELETED_KEY && key !== LEGACY_PENDING_DELETION_KEY && !key.startsWith(PENDING_DELETION_PREFIX)) {
        keys.push(key);
      }
    }
    for (const key of keys) ls.removeItem(key);
  } catch {
    // storage blocked: nothing was stored either
  }
}

/**
 * "Download my data" for the account `userId` (the one the learner is looking at): the server
 * answers 409 if the browser's session is someone else's, and 401 without a session. It never
 * makes a new guest to export instead. Sets finished on this device are sent first: the file is
 * made only once none is left unsent (UNSENT_SETS otherwise), so it holds everything this account
 * has. Throws ApiError or a network error.
 */
export async function exportMyData(userId: string, opts?: { kru?: boolean }): Promise<{ blob: Blob; fileName: string }> {
  // /kru: the server checks the session is `userId` (this store isn't synced there).
  if (!opts?.kru) {
    if (state.user?.id !== userId) throw new ApiError(409, 'account_changed');
    if (state.pending.length > 0) {
      // Verify the existing session without creating a replacement guest.
      const me = await api.me();
      if (!me.user) throw new ApiError(401, 'unauthorized');
      if (me.user.id !== userId) throw new ApiError(409, 'account_changed');
      if (state.user?.id !== userId) throw new ApiError(409, 'account_changed');
      if (flushing) {
        try {
          await flushing;
        } catch {
          // handled by the export-scoped flush below
        }
      }
      if (state.user?.id !== userId) throw new ApiError(409, 'account_changed');
      if (state.pending.length > 0) {
        const beforeIds = new Set(state.pending.map((p) => p.id));
        let rejected = 0;
        try {
          ({ rejected } = await flushPending({ createSession: false }));
        } catch (e) {
          if (e instanceof ApiError && (e.status === 401 || e.status === 409)) throw e;
        }
        if (state.user?.id !== userId) throw new ApiError(409, 'account_changed');
        const anyRejected =
          rejected > 0 ||
          [...beforeIds].some((id) => Boolean(state.results[id]?.rejected));
        if (state.pending.length > 0 || anyRejected) throw new ApiError(0, UNSENT_SETS);
      }
    }
    if (state.user?.id !== userId) throw new ApiError(409, 'account_changed');
  }
  return api.exportData(userId);
}

/** exportMyData's error code while sets finished on this device are not on the server yet. */
export const UNSENT_SETS = 'unsent_sets';

/** Starts syncing in the background and again when the tab comes back or the network returns. */
let syncStarted = false;
/** Idempotent: the ก.พ. home calls it too, for a visitor who got there from a /kru* page. */
export function startSync() {
  if (syncStarted) return;
  syncStarted = true;
  hydrate();
  void sync();
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => void sync());
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void sync();
    });
  }
}

/** Answers of a test page that the server has not confirmed yet: `epoch` is the page that gave them. */
export type KruUnsaved = {
  epoch: number;
  seq: number;
  state: unknown;
  /** The saved state the page's answers build on (a takeover is accepted only from it). */
  base?: { epoch: number; seq: number };
};

/**
 * One key per page (epoch): a page only ever writes and removes its own copy, so two tabs never
 * race on one key (localStorage has no compare-and-delete), and a page's late completion can't
 * remove the copy of a page opened after it.
 */
const unsavedBase = (userId: string, attemptId: string) => `${KRU_UNSAVED_PREFIX}${userId}.${attemptId}.`;
const unsavedKey = (userId: string, attemptId: string, epoch: number) => `${unsavedBase(userId, attemptId)}${epoch}`;

function parseUnsaved(raw: string | null): KruUnsaved | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as KruUnsaved;
    return typeof v?.epoch === 'number' && typeof v.seq === 'number' && v.state && typeof v.state === 'object' ? v : null;
  } catch {
    return null;
  }
}

/** Every page copy of this attempt on this device, oldest page first. */
function unsavedCopies(userId: string, attemptId: string): KruUnsaved[] {
  const ls = storage();
  if (!ls) return [];
  const base = unsavedBase(userId, attemptId);
  const out: KruUnsaved[] = [];
  try {
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (!key?.startsWith(base)) continue;
      const v = parseUnsaved(ls.getItem(key));
      if (v && key === base + v.epoch) out.push(v);
    }
  } catch {
    // storage blocked: nothing kept
  }
  return out.sort((a, b) => a.epoch - b.epoch);
}

/** Every copy from a page before `beforeEpoch`, oldest page first (later pages belong to other tabs). */
export function readKruUnsavedAll(userId: string, attemptId: string, beforeEpoch = Infinity): KruUnsaved[] {
  return unsavedCopies(userId, attemptId).filter((v) => v.epoch < beforeEpoch);
}


/** Keeps a page's copy; false when it could not be stored (no storage, full, or writes blocked). */
export function writeKruUnsaved(userId: string, attemptId: string, value: KruUnsaved): boolean {
  if (kruWritesBlocked(userId)) return false;
  const key = unsavedKey(userId, attemptId, value.epoch);
  try {
    const ls = storage();
    if (!ls) return false;
    ls.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Storage full or blocked: the page still holds the answers and keeps saving them. An older
    // copy of this page stays: its changes carry their times, so it can't undo a later one.
    return false;
  }
}

/**
 * Forgets unsaved answers. With `upTo`, only that page's copy, and only when the server confirmed
 * it (that seq or later); `belowEpoch` drops every copy from pages before it. Without either, all.
 */
export function clearKruUnsaved(userId: string, attemptId: string, upTo?: { epoch: number; seq: number } | { belowEpoch: number }) {
  try {
    const ls = storage();
    if (!ls) return;
    if (upTo && 'epoch' in upTo) {
      const key = unsavedKey(userId, attemptId, upTo.epoch);
      const v = parseUnsaved(ls.getItem(key));
      if (v && v.seq > upTo.seq) return;
      ls.removeItem(key);
      return;
    }
    for (const v of unsavedCopies(userId, attemptId)) {
      if (!upTo || v.epoch < upTo.belowEpoch) ls.removeItem(unsavedKey(userId, attemptId, v.epoch));
    }
  } catch {
    // storage blocked: nothing was kept
  }
}
