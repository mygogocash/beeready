import type {
  AttemptRequest,
  CheckResponse,
  DisplayNameResponse,
  FeaturesResponse,
  MeResponse,
  Profile,
  ProgressSummary,
  RankingResponse,
  RankingWeekParam,
  RecordAttemptResponse,
  ReportRequest,
} from '@beeready/shared';
import { AUTH_BASE_PATH } from '@beeready/shared';

import { getApiOrigin } from './config';

/**
 * Tiny fetch client for the Worker API and Better Auth's endpoints (no better-auth client
 * library: it would add ~20 KB to first load for four calls). Same origin on web, cookies included.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** A more precise reason, when the API gives one (e.g. invalid_name: "profanity"). */
    readonly reason?: string,
  ) {
    super(`${status} ${code}`);
    this.name = 'ApiError';
  }
}

/**
 * How long a request may take, reply included. A request that hangs (a stalled connection) fails
 * like a lost network instead of holding the sync forever: sets stay queued and are sent again
 * under the same ID, which the server counts once.
 */
export const REQUEST_TIMEOUT_MS = 15_000;

async function request<T>(method: string, path: string, body?: unknown, init: { cache?: RequestCache } = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  let text: string;
  try {
    res = await fetch(getApiOrigin() + path, {
      method,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      ...(init.cache ? { cache: init.cache } : {}),
    });
    text = await res.text();
  } catch (e) {
    if (controller.signal.aborted) throw new Error(`${method} ${path} timed out`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // not JSON (e.g. an HTML error page from a proxy)
  }
  if (!res.ok) {
    const code = (data && typeof data === 'object' && ('error' in data ? (data as { error: unknown }).error : (data as { code?: unknown }).code)) || res.statusText;
    const reason = data && typeof data === 'object' && 'reason' in data ? String((data as { reason: unknown }).reason) : undefined;
    throw new ApiError(res.status, String(code), reason);
  }
  return data as T;
}

export const api = {
  me: () => request<MeResponse>('GET', '/api/me'),
  features: () => request<FeaturesResponse>('GET', '/api/features'),
  progress: () => request<ProgressSummary>('GET', '/api/progress'),
  saveProfile: (profile: Profile) => request<ProgressSummary>('PUT', '/api/profile', profile),
  recordAttempt: (attempt: AttemptRequest) => request<RecordAttemptResponse>('POST', '/api/attempts', attempt),
  /** Practice feedback for one answer (the packs carry no answers). A GET the browser may cache. */
  check: (questionId: string, choice: number) =>
    request<CheckResponse>('GET', `/api/check?q=${encodeURIComponent(questionId)}&c=${choice}`),
  report: (report: ReportRequest) => request<{ ok: true }>('POST', '/api/reports', report),
  /**
   * The weekly board. `key` goes into the URL only to skip the browser's short private cache when
   * something that changes the board for this user has happened (a new set, a new name, a new week).
   * `reload` (a retry) asks the server past the cache, and stores the new answer.
   */
  ranking: (week: RankingWeekParam, key: string, reload = false) =>
    request<RankingResponse>('GET', `/api/ranking?week=${week}&v=${encodeURIComponent(key)}`, undefined, reload ? { cache: 'reload' } : {}),
  setDisplayName: (name: string | null) => request<DisplayNameResponse>('PUT', '/api/display-name', { name }),
  resetProgress: () => request<{ ok: true }>('POST', '/api/progress/reset', {}),

  /** Better Auth anonymous plugin: creates a guest user and sets the session cookie. */
  signInAnonymous: () => request<{ user: { id: string } }>('POST', `${AUTH_BASE_PATH}/sign-in/anonymous`, {}),
  /**
   * Starts Google sign-in. Better Auth answers with the Google URL; the browser goes there and comes
   * back to /api/auth/callback/google, which links the guest (onLinkAccount moves their progress).
   */
  signInGoogleUrl: (callbackURL: string) =>
    request<{ url: string; redirect: boolean }>('POST', `${AUTH_BASE_PATH}/sign-in/social`, {
      provider: 'google',
      callbackURL,
      errorCallbackURL: `${callbackURL}${callbackURL.includes('?') ? '&' : '?'}signin=error`,
    }),
  signOut: () => request<{ success: boolean }>('POST', `${AUTH_BASE_PATH}/sign-out`, {}),
};
