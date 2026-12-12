import type {
  AttemptRequest,
  CheckResponse,
  FeaturesResponse,
  MeResponse,
  Profile,
  ProgressSummary,
  RecordAttemptResponse,
  ReportRequest,
  TutorKind,
  TutorResponse,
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
  ) {
    super(`${status} ${code}`);
    this.name = 'ApiError';
  }
}

async function request<T>(method: string, path: string, body?: unknown, cache?: RequestCache): Promise<T> {
  const res = await fetch(getApiOrigin() + path, {
    method,
    cache,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // not JSON (e.g. an HTML error page from a proxy)
  }
  if (!res.ok) {
    const code = (data && typeof data === 'object' && ('error' in data ? (data as { error: unknown }).error : (data as { code?: unknown }).code)) || res.statusText;
    throw new ApiError(res.status, String(code));
  }
  return data as T;
}

export const api = {
  me: () => request<MeResponse>('GET', '/api/me'),
  features: () => request<FeaturesResponse>('GET', '/api/features'),
  progress: () => request<ProgressSummary>('GET', '/api/progress'),
  saveProfile: (profile: Profile) => request<ProgressSummary>('PUT', '/api/profile', profile),
  recordAttempt: (attempt: AttemptRequest) => request<RecordAttemptResponse>('POST', '/api/attempts', attempt),
  /**
   * Practice feedback for one answer (the packs carry no answers). A GET the browser may cache;
   * `reload` skips that cache, so the server sees (and records) the check again.
   */
  check: (questionId: string, choice: number, opts: { reload?: boolean } = {}) =>
    request<CheckResponse>(
      'GET',
      `/api/check?q=${encodeURIComponent(questionId)}&c=${choice}`,
      undefined,
      opts.reload ? 'reload' : undefined,
    ),
  /** The AI tutor's text for a question whose answer this user has seen (403 before that). */
  tutor: (questionId: string, kind: TutorKind) => request<TutorResponse>('POST', '/api/tutor', { questionId, kind }),
  report: (report: ReportRequest) => request<{ ok: true }>('POST', '/api/reports', report),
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
