import type {
  CalendarMark,
  KruSaveRequest,
  KruSavedResponse,
  KruAnalysisResponse,
  KruAttemptResponse,
  KruAttemptState,
  KruCalendarResponse,
  KruCatalogResponse,
  KruDailyPlanResponse,
  KruFlashcardsResponse,
  KruHistoryResponse,
  KruLessonResponse,
  KruLessonsResponse,
  KruMajorId,
  KruMeResponse,
  KruMistakesResponse,
  KruNoticesResponse,
  NoticePrefs,
  KruOpenAttemptResponse,
  KruPrintResponse,
  KruSetPrintResponse,
  KruPartId,
  KruProfile,
  KruQuizRequest,
  KruQuizResponse,
  KruResultResponse,
  KruSaveStateRequest,
  KruSessionsResponse,
  KruSnapshotRef,
  KruStartMistakesRequest,
  KruStartRequest,
  KruSubmitRequest,
  MarkInput,
  PassPlan,
} from '@beeready/shared';
import { AUTH_BASE_PATH, kruErrorMessage } from '@beeready/shared';

import { ApiError, api } from './api';
import { getApiOrigin, nativeClientHeaders } from './config';

/**
 * Client for /api/kru/* (the ครูผู้ช่วย app) and the email sign-up/sign-in of Better Auth.
 * Errors are ApiError with the server's code: 'unauthorized' and 'account_required' mean "go to
 * log-in", 'session_evicted' opens the signed-out popup, 'trial_ended' means "show the plan gate".
 */
/** Notification settings and which channels this learner can get (a LINE sign-in, a real email). */
export type NoticeSettings = { prefs: NoticePrefs; has: { line: boolean; email: boolean } };

let expectedUser: string | null = null;
const sessionEvictedListeners = new Set<() => void>();
let sessionsEvictedToast: ((msg: string) => void) | null = null;

/** The learner this tab shows (kru-hooks keeps it): every ครูผู้ช่วย write says so (X-Kru-User). */
export function setKruExpectedUser(id: string | null) {
  expectedUser = id;
}

/** Current expected learner id for X-Kru-User (avoids circular imports with kru-hooks). */
export function getKruExpectedUser(): string | null {
  return expectedUser;
}

/** Subscribed by kru-hooks so any 401 session_evicted across /api/kru/* opens the popup. */
export function onKruSessionEvicted(fn: () => void): () => void {
  sessionEvictedListeners.add(fn);
  return () => {
    sessionEvictedListeners.delete(fn);
  };
}

/** Toast hook registered by kru-page / kru-hooks to avoid a circular import with kru-toast. */
export function setSessionsEvictedNotifier(fn: (msg: string) => void) {
  sessionsEvictedToast = fn;
}

/** Shows the approved "oldest device signed out" notice when auth evicted an older session. */
function notifyIfSessionsEvicted(headers: Headers) {
  const evicted = Number(headers.get('X-Bee-Sessions-Evicted') ?? '0');
  if (!Number.isFinite(evicted) || evicted <= 0) return;
  const msg = 'เข้าสู่ระบบแล้ว';
  if (sessionsEvictedToast) sessionsEvictedToast(msg);
  else void import('./kru-toast').then((m) => m.showDone(msg, 'ออกจากเครื่องเก่าให้แล้ว'));
}

/** Mistake item extended with optional server-supplied prompt text (no answer key). */

async function requestWithHeaders<T>(
  method: string,
  path: string,
  body?: unknown,
  asUser?: string,
  timeoutMs?: number,
): Promise<{ data: T; headers: Headers }> {
  const headers: Record<string, string> = { ...nativeClientHeaders() };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  // A write made from this tab's view of one learner is refused (409 account_changed) if another
  // tab has since signed in as someone else: a draft never lands in the other account.
  const writer = asUser ?? expectedUser;
  // A read sends it only when asked (asUser): the answer is then known to be that learner's.
  if ((method !== 'GET' || asUser) && writer && path.startsWith(K)) headers['X-Kru-User'] = writer;
  // A deadline only where asked (a stalled answer must reach the page's retry state); it ends as a
  // network failure, like a dropped connection.
  const ctl = timeoutMs && typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  let res: Response;
  let text: string;
  // The deadline must not rest on abort() alone: a stack that ignores it would leave the page
  // loading forever. A second timer rejects the wait itself, a moment after the abort.
  let hardTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    const exchange = (async () => {
      const r = await fetch(getApiOrigin() + path, {
        method,
        credentials: 'include',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctl?.signal,
        // An answer save may still be on its way when the tab closes: let the browser finish it.
        keepalive: method === 'PUT' && path.endsWith('/state'),
      });
      return { r, t: await r.text() };
    })();
    const got = timeoutMs
      ? await Promise.race([
          exchange,
          new Promise<never>((_, reject) => {
            hardTimer = setTimeout(() => {
              exchange.catch(() => undefined);
              const err = new Error(`${method} ${path} timed out`);
              err.name = 'AbortError';
              reject(err);
            }, timeoutMs + 1_000);
          }),
        ])
      : await exchange;
    res = got.r;
    text = got.t;
  } finally {
    if (timer) clearTimeout(timer);
    if (hardTimer) clearTimeout(hardTimer);
  }
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const o = (data ?? {}) as { error?: unknown; code?: unknown; fields?: unknown };
    const err = new ApiError(res.status, String(o.error ?? o.code ?? res.statusText)) as ApiError & { fields?: Record<string, string>; body?: unknown };
    if (o.fields && typeof o.fields === 'object') err.fields = o.fields as Record<string, string>;
    err.body = data;
    if (path.startsWith(K) && isSessionEvicted(err)) {
      for (const fn of sessionEvictedListeners) fn();
    }
    throw err;
  }
  return { data: data as T, headers: res.headers };
}

async function request<T>(method: string, path: string, body?: unknown, asUser?: string, timeoutMs?: number): Promise<T> {
  const { data } = await requestWithHeaders<T>(method, path, body, asUser, timeoutMs);
  return data;
}

/** A random id for one request that may be retried (crypto.randomUUID where the browser has it). */
export function newClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const h = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Field messages from a 400 (profile, calendar mark), keyed by field. */
export function fieldErrors(e: unknown): Record<string, string> {
  return (e as { fields?: Record<string, string> })?.fields ?? {};
}

export function needsSignIn(e: unknown): boolean {
  return e instanceof ApiError && (e.code === 'unauthorized' || e.code === 'account_required');
}

export function isSessionEvicted(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'session_evicted';
}

/**
 * A form-level message for a failed save, or null when the error is only field messages (shown
 * beside the fields). account_changed: another tab signed in as someone else meanwhile.
 */
export function formError(e: unknown): string | null {
  if (Object.keys(fieldErrors(e)).length) return null;
  return errorMessage(e, 'บันทึกไม่สำเร็จ ลองอีกครั้ง');
}

/** For a page that failed to load: its own "not found" text, else why it failed (offline...). */
export function loadErrorMessage(e: unknown, notFound: string): string {
  if (!e || (e instanceof ApiError && e.code === 'not_found')) return notFound;
  return errorMessage(e, notFound);
}

/**
 * The learner-facing message for any failure (toasts and form messages): the API's code, else the
 * status; a fetch that got no answer at all (offline) is a TypeError.
 */
export function errorMessage(e: unknown, fallback?: string): string {
  if (e instanceof ApiError) return kruErrorMessage(e.status, e.code, fallback);
  if (e instanceof TypeError || (e instanceof Error && e.name === 'AbortError')) return kruErrorMessage(0, null, fallback);
  return kruErrorMessage(-1, null, fallback);
}

export function trialEnded(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'trial_ended';
}

/** ภาค ข (and anything else paid-only) refused to an account without a paid plan: show the paid-plan gate. */
export function paidOnly(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'paid_only';
}

const K = '/api/kru';
/** A test's save or submit that has not been answered by then counts as a lost reply (retried as such). */
const WRITE_DEADLINE_MS = 25_000;
/** A read that must settle into the page's retry state instead of loading forever. */
const READ_DEADLINE_MS = 20_000;

export const kruApi = {
  // A deadline: a stalled answer ends as a failed load (Home then offers the retry) instead of waiting forever.
  me: () => request<KruMeResponse>('GET', `${K}/me`, undefined, undefined, 15_000),
  /** `userId`: the account the form was filled for; the server refuses a save into another one. */
  /** Register step 1: creates the profile only if none exists yet (else the stored one comes back). */
  createProfile: (userId: string, p: KruProfile) =>
    request<{ profile: KruProfile }>('PUT', `${K}/profile`, { ...p, ifAbsent: true, expectUserId: userId }, undefined, WRITE_DEADLINE_MS),
  /** Where this account came from (ref/UTM tags the page kept); saved once on the server. */
  recordSource: (src: { ref?: string; utmSource?: string; utmMedium?: string; utmCampaign?: string }) =>
    request<{ saved: boolean }>('POST', `${K}/source`, src, undefined, WRITE_DEADLINE_MS),
  /** บันทึกไว้: saved lessons and questions. */
  saved: (owner?: string) => request<KruSavedResponse>('GET', `${K}/saved`, undefined, owner, READ_DEADLINE_MS),
  setSaved: (b: KruSaveRequest, owner?: string) => request<{ saved: boolean }>('PUT', `${K}/saved`, b, owner, WRITE_DEADLINE_MS),
  /** Live username check while typing (public): `available` false with `error` when malformed. */
  usernameAvailable: (u: string) =>
    request<{ username: string; available: boolean; error?: string }>('GET', `${K}/username?u=${encodeURIComponent(u)}`, undefined, undefined, READ_DEADLINE_MS),
  /** Changes only the given fields, on top of the stored profile (other tabs' edits are kept). */
  patchProfile: (userId: string, patch: Partial<KruProfile>) =>
    request<{ profile: KruProfile }>('PUT', `${K}/profile`, { ...patch, partial: true, expectUserId: userId }, undefined, WRITE_DEADLINE_MS),
  // `owner`: the learner the page shows; refused (409 account_changed) if the session is someone else's.
  analysis: (owner?: string) => request<KruAnalysisResponse>('GET', `${K}/analysis`, undefined, owner, READ_DEADLINE_MS),
  // Notifications (L, 2026-12-21): inbox, settings, this phone's push token.
  notices: (owner?: string) => request<KruNoticesResponse>('GET', `${K}/notices`, undefined, owner, READ_DEADLINE_MS),
  readNotices: (ids?: string[], owner?: string) => request<null>('POST', `${K}/notices/read`, ids ? { ids } : {}, owner, WRITE_DEADLINE_MS),
  noticePrefs: (owner?: string) => request<NoticeSettings>('GET', `${K}/notices/prefs`, undefined, owner, READ_DEADLINE_MS),
  saveNoticePrefs: (p: Partial<NoticePrefs>, owner?: string) => request<NoticeSettings>('PUT', `${K}/notices/prefs`, p, owner, WRITE_DEADLINE_MS),
  savePushToken: (token: string, platform: string) => request<null>('POST', `${K}/notices/push`, { token, platform }, undefined, WRITE_DEADLINE_MS),
  deletePushToken: (token: string) => request<null>('DELETE', `${K}/notices/push`, { token }, undefined, WRITE_DEADLINE_MS),
  calendar: (owner?: string) => request<KruCalendarResponse>('GET', `${K}/calendar`, undefined, owner, READ_DEADLINE_MS),
  // `owner`: the learner whose calendar the popup was opened on (a write for anyone else is refused).
  /** clientId: one id per new mark, the same on a retry, so a lost answer never adds it twice. */
  addMark: (m: MarkInput, owner: string, clientId?: string) => request<{ mark: CalendarMark }>('POST', `${K}/calendar`, { ...m, clientId }, owner, WRITE_DEADLINE_MS),
  updateMark: (id: string, m: MarkInput, owner: string) => request<{ mark: CalendarMark }>('PUT', `${K}/calendar/${encodeURIComponent(id)}`, m, owner, WRITE_DEADLINE_MS),
  deleteMark: (id: string, owner: string) => request<null>('DELETE', `${K}/calendar/${encodeURIComponent(id)}`, undefined, owner, WRITE_DEADLINE_MS),
  lessons: (owner?: string) => request<KruLessonsResponse>('GET', `${K}/lessons`, undefined, owner, READ_DEADLINE_MS),
  lesson: (id: string, owner?: string) => request<KruLessonResponse>('GET', `${K}/lessons/${encodeURIComponent(id)}`, undefined, owner, READ_DEADLINE_MS),
  reading: (id: string, seen: string[], expectUserId: string) =>
    request<{ seen: string[] }>('PUT', `${K}/lessons/${encodeURIComponent(id)}/reading`, { seen, expectUserId }, undefined, WRITE_DEADLINE_MS),
  quiz: (id: string, answers: KruQuizRequest['answers'], submissionId?: string, quizRev?: string) =>
    request<KruQuizResponse>('POST', `${K}/lessons/${encodeURIComponent(id)}/quiz`, { answers, submissionId, quizRev } satisfies Partial<KruQuizRequest>, undefined, WRITE_DEADLINE_MS),
  /** owner: the learner the page shows (a restart must only drop that learner's unfinished try). */
  startSet: (id: string, body: KruStartRequest, owner?: string) =>
    request<KruOpenAttemptResponse>('POST', `${K}/sets/${encodeURIComponent(id)}/start`, body, owner, WRITE_DEADLINE_MS),
  /**
   * Opens an attempt on this page: an unfinished one gets a new page number (its saves count from
   * then on), a finished one gives its results. With `owner`, refused (409 account_changed) unless
   * the session is still that learner's.
   */
  openAttempt: (id: string, owner?: string) => request<KruAttemptResponse>('POST', `${K}/attempts/${encodeURIComponent(id)}/open`, {}, owner, WRITE_DEADLINE_MS),
  /**
   * epoch: this page's number (pageEpoch); seq: this save's number on the page, increasing; base:
   * the saved state the answers build on. A 409 snapshot_changed carries the state to merge into.
   */
  /** owner: the learner the test page runs for (refused with account_changed if the session is someone else's). */
  saveState: (id: string, state: KruAttemptState, epoch: number, seq: number, base: KruSnapshotRef, owner?: string) =>
    request<null>('PUT', `${K}/attempts/${encodeURIComponent(id)}/state`, { state, epoch, seq, base } satisfies KruSaveStateRequest, owner, WRITE_DEADLINE_MS),
  /** epoch: the page sending it (pageEpoch); refused with stale_page if another page took over. */
  submit: (id: string, answers: KruSubmitRequest['answers'], epoch: number, base: KruSnapshotRef, owner?: string) =>
    request<KruResultResponse>('POST', `${K}/attempts/${encodeURIComponent(id)}/submit`, { answers, epoch, base } satisfies KruSubmitRequest, owner, WRITE_DEADLINE_MS),
  /** A set's questions, without answers, for its printable question paper and answer sheet. */
  printSet: (id: string, owner?: string) => request<KruSetPrintResponse>('GET', `${K}/sets/${encodeURIComponent(id)}/print`, undefined, owner, READ_DEADLINE_MS),
  /** The lesson with its quiz answers, for the printable A4 pages (lib/kru-print.ts). */
  printLesson: (id: string, owner?: string) => request<KruPrintResponse>('GET', `${K}/lessons/${encodeURIComponent(id)}/print`, undefined, owner, READ_DEADLINE_MS),
  /** Every ready lesson (optionally filtered by part) in one printable file: paid plans only (403 paid_only otherwise). */
  printAll: (owner?: string, part?: KruPartId) =>
    request<KruPrintResponse>('GET', `${K}/print/all${part ? `?part=${encodeURIComponent(part)}` : ''}`, undefined, owner, 40_000),
  history: (part: KruPartId, owner?: string) => request<KruHistoryResponse>('GET', `${K}/history?part=${part}`, undefined, owner, READ_DEADLINE_MS),
  mistakes: (filter?: { part?: KruPartId; subject?: string }, owner?: string) => {
    const q = new URLSearchParams();
    if (filter?.part) q.set('part', filter.part);
    if (filter?.subject) q.set('subject', filter.subject);
    const qs = q.toString();
    return request<KruMistakesResponse>('GET', `${K}/mistakes${qs ? `?${qs}` : ''}`, undefined, owner, READ_DEADLINE_MS);
  },
  startMistakes: (req: KruStartMistakesRequest = {}, owner?: string) =>
    request<KruOpenAttemptResponse>('POST', `${K}/mistakes/start`, req, owner, WRITE_DEADLINE_MS),
  daily: (owner?: string) => request<KruDailyPlanResponse>('GET', `${K}/daily`, undefined, owner, READ_DEADLINE_MS),
  startDaily: (owner?: string) => request<KruOpenAttemptResponse>('POST', `${K}/daily/start`, {}, owner, WRITE_DEADLINE_MS),
  sessions: (owner?: string) => request<KruSessionsResponse>('GET', `${K}/sessions`, undefined, owner, READ_DEADLINE_MS),
  revokeSession: (id: string, owner?: string) =>
    request<null>('DELETE', `${K}/sessions/${encodeURIComponent(id)}`, undefined, owner, WRITE_DEADLINE_MS),
  catalog: () => request<KruCatalogResponse>('GET', `${K}/catalog`, undefined, undefined, READ_DEADLINE_MS),
  flashcards: async (params?: { subjectId?: string; topicId?: string; majorId?: KruMajorId; partId?: KruPartId; lessonId?: string }) => {
    const PAGE = 200; // the most the Worker returns in one answer
    const page = (offset: number) => {
      const q = new URLSearchParams();
      if (params?.partId) q.set('part', params.partId);
      if (params?.subjectId) q.set('subjectId', params.subjectId);
      if (params?.topicId) q.set('topicId', params.topicId);
      if (params?.majorId) q.set('majorId', params.majorId);
      if (params?.lessonId) q.set('categoryId', `lesson:${params.lessonId}`);
      q.set('limit', String(PAGE));
      if (offset > 0) q.set('offset', String(offset));
      return request<KruFlashcardsResponse>('GET', `${K}/flashcards?${q.toString()}`, undefined, undefined, READ_DEADLINE_MS);
    };
    // Every card, not just the first page: the count shown is the whole deck, so all of it must open.
    const first = await page(0);
    const more: Promise<KruFlashcardsResponse>[] = [];
    for (let offset = first.cards.length; offset > 0 && offset < first.total; offset += PAGE) more.push(page(offset));
    const rest = await Promise.all(more);
    return { ...first, cards: [...first.cards, ...rest.flatMap((r) => r.cards)] };
  },
  billingCheckoutKru: (plan: PassPlan, userId: string, checkoutKey?: string) =>
    api.billingCheckout(plan, userId, { returnTo: '/kru/plans', checkoutKey }),

  /**
   * token null: the address must be verified first (a link was mailed; it opens callbackURL signed
   * in). The answer is the same for an address that already has an account, by design.
   */
  signUpEmail: (b: { name: string; email: string; password: string; callbackURL?: string }) =>
    request<{ token: string | null; user: { id: string } }>('POST', `${AUTH_BASE_PATH}/sign-up/email`, b, undefined, WRITE_DEADLINE_MS),
  signInEmail: async (b: { email: string; password: string }) => {
    const { data, headers } = await requestWithHeaders<{ user: { id: string } }>(
      'POST',
      `${AUTH_BASE_PATH}/sign-in/email`,
      b,
      undefined,
      WRITE_DEADLINE_MS,
    );
    notifyIfSessionsEvicted(headers);
    return data;
  },
  resendVerification: (email: string, callbackURL = '/login?verified=1') =>
    request<{ status?: boolean }>('POST', `${AUTH_BASE_PATH}/send-verification-email`, { email, callbackURL }, undefined, WRITE_DEADLINE_MS),
  requestPasswordReset: (email: string, redirectTo = '/reset-password') =>
    request<{ status?: boolean }>('POST', `${AUTH_BASE_PATH}/request-password-reset`, { email, redirectTo }, undefined, WRITE_DEADLINE_MS),
  resetPassword: (newPassword: string, token: string) =>
    request<{ status?: boolean }>('POST', `${AUTH_BASE_PATH}/reset-password`, { newPassword, token }, undefined, WRITE_DEADLINE_MS),
  signInSocialUrl: (provider: 'google' | 'line' | 'apple', callbackURL: string) =>
    request<{ url: string; redirect: boolean }>('POST', `${AUTH_BASE_PATH}/sign-in/social`, {
      provider,
      callbackURL,
      errorCallbackURL: `/login?signin=error`,
    }, undefined, WRITE_DEADLINE_MS),
  signInAppleIdToken: async (token: string, nonce?: string) => {
    const { data, headers } = await requestWithHeaders<{ user: { id: string } }>(
      'POST',
      `${AUTH_BASE_PATH}/sign-in/social`,
      {
        provider: 'apple',
        idToken: nonce ? { token, nonce } : { token },
      },
      undefined,
      WRITE_DEADLINE_MS,
    );
    notifyIfSessionsEvicted(headers);
    return data;
  },
  signInPhoneFirebase: async (idToken: string, native = false) => {
    const { data, headers } = await requestWithHeaders<{ ok: boolean; code?: string; user?: { id: string; name: string; email: string } }>(
      'POST',
      `${AUTH_BASE_PATH}/phone/firebase`,
      { idToken, native },
      undefined,
      WRITE_DEADLINE_MS,
    );
    if (!native) notifyIfSessionsEvicted(headers);
    return data;
  },
  signInLineLiff: async (idToken: string, nonce?: string) => {
    const { data, headers } = await requestWithHeaders<{ ok: boolean; user: { id: string; name: string; email: string; isAnonymous: boolean } }>(
      'POST',
      `${AUTH_BASE_PATH}/line/liff`,
      nonce ? { idToken, nonce } : { idToken },
      undefined,
      WRITE_DEADLINE_MS,
    );
    notifyIfSessionsEvicted(headers);
    return data;
  },
  exchangeNativeAuthCode: async (code: string) => {
    const { data, headers } = await requestWithHeaders<{ ok: boolean; user: { id: string; name: string; email: string } }>(
      'POST',
      `${AUTH_BASE_PATH}/native/exchange`,
      { code },
      undefined,
      WRITE_DEADLINE_MS,
    );
    notifyIfSessionsEvicted(headers);
    return data;
  },
  signOut: () => request<{ success: boolean }>('POST', `${AUTH_BASE_PATH}/sign-out`, {}, undefined, WRITE_DEADLINE_MS),
};
