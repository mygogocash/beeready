import type {
  CardIntentResponse,
  PaymentRow,
  PromptPayOrder,
  AccessResponse,
  AttemptRequest,
  BillingStatus,
  CheckResponse,
  DeleteAccountRequest,
  DeleteAccountResponse,
  FeaturesResponse,
  FreeRoundGradeResponse,
  FreePlayerProfile,
  FreeRankAllResponse,
  FreeRankResponse,
  FreeRoundResponse,
  PassPlan,
  PromoResponse,
  MeResponse,
  Profile,
  ProgressSummary,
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
  ) {
    super(`${status} ${code}`);
    this.name = 'ApiError';
  }
}

function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null; // not JSON (e.g. an HTML error page from a proxy)
  }
}

function errorOf(res: Response, data: unknown): ApiError {
  const code = (data && typeof data === 'object' && ('error' in data ? (data as { error: unknown }).error : (data as { code?: unknown }).code)) || res.statusText;
  return new ApiError(res.status, String(code));
}

async function request<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
  // A deadline only where asked: a stalled answer ends like a dropped connection (no answer at all).
  const ctl = timeoutMs && typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  let res: Response;
  let text: string;
  try {
    res = await fetch(getApiOrigin() + path, {
      method,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctl?.signal,
    });
    text = await res.text();
  } finally {
    if (timer) clearTimeout(timer);
  }
  const data = parse(text);
  if (!res.ok) throw errorOf(res, data);
  return data as T;
}

/** GET /api/account/export: the learner's data as a file (the body is kept as it came). */
async function download(path: string): Promise<{ blob: Blob; fileName: string }> {
  const res = await fetch(getApiOrigin() + path, { credentials: 'include' });
  if (!res.ok) throw errorOf(res, parse(await res.text()));
  const fileName = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'beeready-data.json';
  return { blob: await res.blob(), fileName };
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
  resetProgress: () => request<{ ok: true }>('POST', '/api/progress/reset', {}),
  /** Deletes the account and all its data; `confirm` is the word the learner typed ("ลบ"). */
  deleteAccount: (body: DeleteAccountRequest) => request<DeleteAccountResponse>('POST', '/api/account/delete', body, 30_000),
  /** Whether a deletion whose answer was lost went through: its outcome, or null if it did not. */
  deletionStatus: async (requestId: string) => {
    try {
      const result = await request<DeleteAccountResponse>('GET', `/api/account/deletion?requestId=${encodeURIComponent(requestId)}`, undefined, 30_000);
      if (result?.ok !== true || typeof result.progressErased !== 'boolean') throw new Error('invalid_deletion_receipt');
      return result;
    } catch (e) {
      // Only this code means "no such deletion"; any other 404 (an older Worker without the route)
      // says nothing, like a network error.
      if (e instanceof ApiError && e.status === 404 && e.code === 'no_such_deletion') return null;
      throw e;
    }
  },
  /** For the account the learner is looking at (409 if the session is someone else's by now). */
  exportData: (userId: string) => download(`/api/account/export?userId=${encodeURIComponent(userId)}`),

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
  /** The free-period counter and (signed in) the user's own free period; `ref` tags a first visit. */
  promo: (userId?: string | null, ref?: string | null) => {
    const q = new URLSearchParams(userId ? { userId } : { guest: '1' });
    if (userId && ref) q.set('ref', ref);
    return request<PromoResponse>('GET', `/api/promo?${q}`);
  },
  /** Full access now, or the free tier limits. */
  access: (userId: string, ref?: string | null) => {
    const q = new URLSearchParams({ userId });
    if (ref) q.set('ref', ref);
    return request<AccessResponse>('GET', `/api/access?${q}`);
  },
  billingStatus: () => request<BillingStatus>('GET', '/api/billing/status'),
  /** Stripe Checkout URL for a one-time pass: the app sends the browser there. */
  billingCheckout: (plan: PassPlan, userId: string, opts?: { returnTo?: '/kru/plans' | '/account'; checkoutKey?: string }) =>
    request<{ url: string }>('POST', '/api/billing/checkout', { plan, userId, ...opts }),
  billingHistory: () => request<{ rows: PaymentRow[] }>('GET', '/api/billing/history'),
  /** In-app card form: a PaymentIntent the Stripe Payment Element confirms. */
  billingIntent: (plan: PassPlan, userId: string, checkoutKey?: string) =>
    request<CardIntentResponse>('POST', '/api/billing/intent', { plan, userId, checkoutKey }),
  /** Direct PromptPay: a new order with its QR (SVG). */
  promptpayOrder: (plan: PassPlan) => request<PromptPayOrder>('POST', '/api/billing/promptpay', { plan }),
  promptpayGet: (id: string) => request<PromptPayOrder>('GET', `/api/billing/promptpay/${encodeURIComponent(id)}`),
  promptpayReview: (id: string) => request<PromptPayOrder>('POST', `/api/billing/promptpay/${encodeURIComponent(id)}/review`, {}),
  /** Sends the slip picture itself as the body. */
  promptpaySlip: async (id: string, image: Blob): Promise<PromptPayOrder> => {
    const res = await fetch(`${getApiOrigin()}/api/billing/promptpay/${encodeURIComponent(id)}/slip`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': image.type || 'image/jpeg' },
      body: image,
    });
    const data = parse(await res.text());
    if (!res.ok) throw errorOf(res, data);
    return data as PromptPayOrder;
  },
  /** The public free round: no sign-in. */
  freeRound: () => request<FreeRoundResponse>('GET', '/api/free-round'),
  freeRoundGrade: (round: number, answers: (number | null)[], play?: { player: string; durationMs: number; profile: FreePlayerProfile }) =>
    request<FreeRoundGradeResponse>('POST', '/api/free-round/grade', { round, answers, ...play }),
  /** Today's ranking for this browser's player id (and whether it is open yet). */
  freeRank: (player: string) => request<FreeRankResponse>('GET', `/api/free-round/rank?player=${encodeURIComponent(player)}`),
  freeRankAll: (player: string, opts: { major?: string; offset?: number } = {}) =>
    request<FreeRankAllResponse>(
      'GET',
      `/api/free-round/rank/all?player=${encodeURIComponent(player)}${opts.major ? `&major=${encodeURIComponent(opts.major)}` : ''}${opts.offset ? `&offset=${opts.offset}` : ''}`,
    ),
  signOut: () => request<{ success: boolean }>('POST', `${AUTH_BASE_PATH}/sign-out`, {}),
};
