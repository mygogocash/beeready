import type {
  CardIntentResponse,
  PaymentRow,
  PromptPayOrder,
  AccessResponse,
  AnalyticsIdResponse,
  AttemptRequest,
  BillingStatus,
  CheckResponse,
  DeleteAccountRequest,
  DeleteAccountResponse,
  DisplayNameResponse,
  FeaturesResponse,
  FreeRoundGradeResponse,
  FreePlayerProfile,
  FreeRankAllResponse,
  FreeRankResponse,
  FreeRoundResponse,
  PassPlan,
  PromoResponse,
  PublicConfigResponse,
  MeResponse,
  Profile,
  ProgressSummary,
  RankingResponse,
  RankingWeekParam,
  RecordAttemptResponse,
  ReportRequest,
  TutorKind,
  TutorResponse,
} from '@beeready/shared';
import { AUTH_BASE_PATH } from '@beeready/shared';

import { getApiOrigin, nativeClientHeaders } from './config';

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

function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null; // not JSON (e.g. an HTML error page from a proxy)
  }
}

function errorOf(res: Response, data: unknown): ApiError {
  const code = (data && typeof data === 'object' && ('error' in data ? (data as { error: unknown }).error : (data as { code?: unknown }).code)) || res.statusText;
  const reason = data && typeof data === 'object' && 'reason' in data ? String((data as { reason: unknown }).reason) : undefined;
  return new ApiError(res.status, String(code), reason);
}

/**
 * How long a request may take, reply included. A request that hangs (a stalled connection) fails
 * like a lost network instead of holding the sync forever: sets stay queued and are sent again
 * under the same ID, which the server counts once.
 */
export const REQUEST_TIMEOUT_MS = 15_000;

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  opts?: number | { cache?: RequestCache; timeoutMs?: number },
): Promise<T> {
  const timeoutMs = typeof opts === 'number' ? opts : (opts?.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const cache = typeof opts === 'object' ? opts?.cache : undefined;
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  let res: Response;
  let text: string;
  try {
    res = await fetch(getApiOrigin() + path, {
      method,
      credentials: 'include',
      headers: { ...nativeClientHeaders(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctl?.signal,
      ...(cache ? { cache } : {}),
    });
    text = await res.text();
  } catch (e) {
    if (ctl?.signal.aborted) throw new Error(`${method} ${path} timed out`);
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
  }
  const data = parse(text);
  if (!res.ok) throw errorOf(res, data);
  return data as T;
}

const UPLOAD_TIMEOUT_MS = 30_000;
const PUBLIC_CACHE_TTL_MS = 60_000;
let featuresCache: { value: FeaturesResponse; expiresAt: number } | null = null;
let featuresInFlight: Promise<FeaturesResponse> | null = null;
let featuresGen = 0;
let guestPromoCache: { value: PromoResponse; expiresAt: number } | null = null;
let guestPromoInFlight: Promise<PromoResponse> | null = null;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  label: string,
): Promise<{ res: Response; cleanup: () => void; ctl: AbortController | null }> {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  const cleanup = () => {
    if (timer) clearTimeout(timer);
  };
  try {
    const res = await fetch(url, { ...init, signal: ctl?.signal });
    return { res, cleanup, ctl };
  } catch (e) {
    cleanup();
    if (ctl?.signal.aborted) throw new Error(`${label} timed out`);
    throw e;
  }
}

/** GET /api/account/export: the learner's data as a file (the body is kept as it came). */
async function download(path: string, timeoutMs = UPLOAD_TIMEOUT_MS): Promise<{ blob: Blob; fileName: string }> {
  const { res, cleanup, ctl } = await fetchWithTimeout(
    getApiOrigin() + path,
    { credentials: 'include', headers: nativeClientHeaders() },
    timeoutMs,
    `GET ${path}`,
  );
  try {
    if (!res.ok) throw errorOf(res, parse(await res.text()));
    const fileName = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'beeready-data.json';
    return { blob: await res.blob(), fileName };
  } catch (e) {
    if (ctl?.signal.aborted) throw new Error(`GET ${path} timed out`);
    throw e;
  } finally {
    cleanup();
  }
}

export const api = {
  me: () => request<MeResponse>('GET', '/api/me'),
  features: (opts?: { fresh?: boolean }): Promise<FeaturesResponse> => {
    if (!opts?.fresh) {
      if (featuresCache && Date.now() < featuresCache.expiresAt) return Promise.resolve(featuresCache.value);
      if (featuresInFlight) return featuresInFlight;
    }
    const gen = ++featuresGen;
    const p = request<FeaturesResponse>('GET', '/api/features')
      .then((value) => {
        if (gen === featuresGen) {
          featuresCache = { value, expiresAt: Date.now() + PUBLIC_CACHE_TTL_MS };
        }
        return value;
      })
      .finally(() => {
        if (featuresInFlight === p) featuresInFlight = null;
      });
    featuresInFlight = p;
    return p;
  },
  publicConfig: () => request<PublicConfigResponse>('GET', '/api/public-config'),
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
      opts.reload ? { cache: 'reload' } : undefined,
    ),
  /** The AI tutor's text for a question whose answer this user has seen (403 before that). */
  tutor: (questionId: string, kind: TutorKind) => request<TutorResponse>('POST', '/api/tutor', { questionId, kind }),
  report: (report: ReportRequest) => request<{ ok: true; userId?: string }>('POST', '/api/reports', report),
  /**
   * The weekly board. `key` goes into the URL only to skip the browser's short private cache when
   * something that changes the board for this user has happened (a new set, a new name, a new week).
   * `reload` (a retry) asks the server past the cache, and stores the new answer.
   */
  ranking: (week: RankingWeekParam, key: string, reload = false) =>
    request<RankingResponse>('GET', `/api/ranking?week=${week}&v=${encodeURIComponent(key)}`, undefined, reload ? { cache: 'reload' } : {}),
  setDisplayName: (name: string | null) => request<DisplayNameResponse>('PUT', '/api/display-name', { name }),
  resetProgress: () => request<{ ok: true }>('POST', '/api/progress/reset', {}),
  /** The pseudonymous analytics ID; asked for only after the learner accepts analytics. */
  analyticsId: () => request<AnalyticsIdResponse>('GET', '/api/analytics/id'),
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
  promo: (userId?: string | null, ref?: string | null): Promise<PromoResponse> => {
    if (!userId && !ref) {
      if (guestPromoCache && Date.now() < guestPromoCache.expiresAt) return Promise.resolve(guestPromoCache.value);
      if (guestPromoInFlight) return guestPromoInFlight;
      const p = request<PromoResponse>('GET', '/api/promo?guest=1')
        .then((value) => {
          guestPromoCache = { value, expiresAt: Date.now() + PUBLIC_CACHE_TTL_MS };
          return value;
        })
        .finally(() => {
          if (guestPromoInFlight === p) guestPromoInFlight = null;
        });
      guestPromoInFlight = p;
      return p;
    }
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
  /** The package picked before sign-up ('free' = choose the free trial instead); the server ignores it while payment is off. */
  signupPlan: (plan: PassPlan | 'free') => request<{ ok: boolean; active: boolean }>('POST', '/api/billing/signup-plan', { plan }),
  /** Stripe Checkout URL for a one-time pass: the app sends the browser there. */
  billingCheckout: (plan: PassPlan, userId: string, opts?: { returnTo?: '/kru/plans' | '/account'; checkoutKey?: string }) =>
    request<{ url: string }>('POST', '/api/billing/checkout', { plan, userId, ...opts }),
  billingHistory: () => request<{ rows: PaymentRow[] }>('GET', '/api/billing/history'),
  /** The contact e-mail for the receipt and refunds, for an account that has none. */
  savePayEmail: (email: string) => request<{ ok: true }>('PUT', '/api/billing/email', { email }),
  /**
   * In-app payment: a PaymentIntent for the card form (method 'card') or for the PromptPay QR on the page.
   * The same checkoutKey gives the same PaymentIntent back.
   */
  billingIntent: (plan: PassPlan, userId: string, checkoutKey?: string, method?: 'card') =>
    request<CardIntentResponse>('POST', '/api/billing/intent', { plan, userId, checkoutKey, method }),
  /** Direct PromptPay: a new order with its QR (SVG). */
  promptpayOrder: (plan: PassPlan) => request<PromptPayOrder>('POST', '/api/billing/promptpay', { plan }),
  promptpayGet: (id: string) => request<PromptPayOrder>('GET', `/api/billing/promptpay/${encodeURIComponent(id)}`),
  promptpayReview: (id: string) => request<PromptPayOrder>('POST', `/api/billing/promptpay/${encodeURIComponent(id)}/review`, {}),
  /** Sends the slip picture itself as the body. */
  promptpaySlip: async (id: string, image: Blob): Promise<PromptPayOrder> => {
    const path = `/api/billing/promptpay/${encodeURIComponent(id)}/slip`;
    const { res, cleanup, ctl } = await fetchWithTimeout(
      getApiOrigin() + path,
      {
        method: 'POST',
        credentials: 'include',
        headers: { ...nativeClientHeaders(), 'Content-Type': image.type || 'image/jpeg' },
        body: image,
      },
      UPLOAD_TIMEOUT_MS,
      `POST ${path}`,
    );
    try {
      const data = parse(await res.text());
      if (!res.ok) throw errorOf(res, data);
      return data as PromptPayOrder;
    } catch (e) {
      if (ctl?.signal.aborted) throw new Error(`POST ${path} timed out`);
      throw e;
    } finally {
      cleanup();
    }
  },
  /** After a Stripe PromptPay payment: the slip, kept as a record for the team. */
  passSlip: async (passId: string, image: Blob): Promise<void> => {
    const path = `/api/billing/passes/${encodeURIComponent(passId)}/slip`;
    const { res, cleanup, ctl } = await fetchWithTimeout(
      getApiOrigin() + path,
      {
        method: 'POST',
        credentials: 'include',
        headers: { ...nativeClientHeaders(), 'Content-Type': image.type || 'image/jpeg' },
        body: image,
      },
      UPLOAD_TIMEOUT_MS,
      `POST ${path}`,
    );
    try {
      if (!res.ok) throw errorOf(res, parse(await res.text()));
    } catch (e) {
      if (ctl?.signal.aborted) throw new Error(`POST ${path} timed out`);
      throw e;
    } finally {
      cleanup();
    }
  },
  /** The public free round: no sign-in. */
  freeRound: () => request<FreeRoundResponse>('GET', '/api/free-round'),
  /** Asks the Worker to note when a play begins: its time, not the browser's, ranks the play. */
  freeRoundStart: (player?: string) => request<{ round: number; token: string }>('POST', '/api/free-round/start', player ? { player } : {}),
  freeRoundGrade: (round: number, answers: (number | null)[], play?: { player: string; durationMs: number; profile: FreePlayerProfile; token?: string }) =>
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
