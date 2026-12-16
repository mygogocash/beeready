import type {
  CalendarMark,
  KruAnalysisResponse,
  KruAttemptResponse,
  KruAttemptState,
  KruCalendarResponse,
  KruHistoryResponse,
  KruLessonResponse,
  KruLessonsResponse,
  KruMeResponse,
  KruOpenAttemptResponse,
  KruPrintResponse,
  KruPartId,
  KruProfile,
  KruQuizRequest,
  KruQuizResponse,
  KruResultResponse,
  KruSaveStateRequest,
  KruSnapshotRef,
  KruStartRequest,
  KruSubmitRequest,
  MarkInput,
} from '@beeready/shared';
import { AUTH_BASE_PATH, kruErrorMessage } from '@beeready/shared';

import { ApiError } from './api';
import { getApiOrigin } from './config';

/**
 * Client for /api/kru/* (the ครูผู้ช่วย app) and the email sign-up/sign-in of Better Auth.
 * Errors are ApiError with the server's code: 'unauthorized' and 'account_required' mean "go to
 * log-in", 'trial_ended' means "show the plan gate".
 */
let expectedUser: string | null = null;

/** The learner this tab shows (kru-hooks keeps it): every ครูผู้ช่วย write says so (X-Kru-User). */
export function setKruExpectedUser(id: string | null) {
  expectedUser = id;
}

async function request<T>(method: string, path: string, body?: unknown, asUser?: string, timeoutMs?: number): Promise<T> {
  const headers: Record<string, string> = {};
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
  try {
    res = await fetch(getApiOrigin() + path, {
      method,
      credentials: 'include',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctl?.signal,
    });
    text = await res.text();
  } finally {
    if (timer) clearTimeout(timer);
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
    throw err;
  }
  return data as T;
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
  /** Changes only the given fields, on top of the stored profile (other tabs' edits are kept). */
  patchProfile: (userId: string, patch: Partial<KruProfile>) =>
    request<{ profile: KruProfile }>('PUT', `${K}/profile`, { ...patch, partial: true, expectUserId: userId }, undefined, WRITE_DEADLINE_MS),
  // `owner`: the learner the page shows; refused (409 account_changed) if the session is someone else's.
  analysis: (owner?: string) => request<KruAnalysisResponse>('GET', `${K}/analysis`, undefined, owner, READ_DEADLINE_MS),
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
  /** The lesson with its quiz answers, for the printable A4 pages (lib/kru-print.ts). */
  printLesson: (id: string, owner?: string) => request<KruPrintResponse>('GET', `${K}/lessons/${encodeURIComponent(id)}/print`, undefined, owner, READ_DEADLINE_MS),
  /** Every lesson in one printable file: paid plans only (403 paid_only otherwise). */
  printAll: (owner?: string) => request<KruPrintResponse>('GET', `${K}/print/all`, undefined, owner, 40_000),
  history: (part: KruPartId, owner?: string) => request<KruHistoryResponse>('GET', `${K}/history?part=${part}`, undefined, owner, READ_DEADLINE_MS),

  /**
   * token null: the address must be verified first (a link was mailed; it opens callbackURL signed
   * in). The answer is the same for an address that already has an account, by design.
   */
  signUpEmail: (b: { name: string; email: string; password: string; callbackURL?: string }) =>
    request<{ token: string | null; user: { id: string } }>('POST', `${AUTH_BASE_PATH}/sign-up/email`, b, undefined, WRITE_DEADLINE_MS),
  signInEmail: (b: { email: string; password: string }) => request<{ user: { id: string } }>('POST', `${AUTH_BASE_PATH}/sign-in/email`, b, undefined, WRITE_DEADLINE_MS),
  signInSocialUrl: (provider: 'google' | 'line', callbackURL: string) =>
    request<{ url: string; redirect: boolean }>('POST', `${AUTH_BASE_PATH}/sign-in/social`, {
      provider,
      callbackURL,
      errorCallbackURL: `/kru/login?signin=error`,
    }, undefined, WRITE_DEADLINE_MS),
  signOut: () => request<{ success: boolean }>('POST', `${AUTH_BASE_PATH}/sign-out`, {}, undefined, WRITE_DEADLINE_MS),
};
