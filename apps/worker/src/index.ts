import {
  type AnalyticsIdResponse,
  type AttemptKind,
  type AttemptRequest,
  type CheckResponse,
  DAILY_GOALS,
  DATA_EXPORT_FORMAT,
  DELETE_CONFIRM_WORD,
  DELETE_REQUEST_ID_PATTERN,
  type DataExport,
  type DeleteAccountRequest,
  type DeleteAccountResponse,
  type DisplayNameRequest,
  type ExportedAccount,
  FREE_ROUND_QUESTIONS,
  type FeaturesResponse,
  KRU_CATALOG,
  type MeResponse,
  type Profile,
  type PublicConfigResponse,
  RANKING_DAILY_XP_CAP,
  RANKING_TOP,
  RANKING_WEEKS,
  REPORT_REASONS,
  type RankingResponse,
  type RankingWeekParam,
  type RecordAttemptResponse,
  type ReportRequest,
  type ReviewItem,
  SERVER_SCORED_KINDS,
  SITE_CONFIG,
  type TutorResponse,
  UnknownQuestionError,
  bangkokDay,
  checkAnswerSet,
  isDayKey,
  isTutorKind,
  nicknameFor,
  previousWeekId,
  scoreAnswers,
  validateDisplayName,
  weekFinal,
  weekIdOf,
  weekRange,
  xpFor,
} from '@beeready/shared';
import { type Context, Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

import { analyticsId, posthogConfig } from './analytics';
import { resolveAppleClientSecret } from './apple-secret';
import { createAuth, isSessionEvicted, listUserSessions, revokeUserSession, verifySessionFast } from './auth';
import { isValidCodeChallenge, mintNativeAuthCode } from './auth-extensions';
import { accessOf, accessRoutes, paywallOn } from './access';
import { PLACEHOLDER_EMAIL, billingRoutes } from './billing';
import { freeRoundRoutes, pruneFreePlays } from './free-round';
import { promptpayRoutes } from './promptpay';
import { adminLearnerRoutes } from './admin-learners';
import { adminSlipRoutes } from './admin-slips';
import { passSlipRoutes } from './pass-slips';
import { adminBankRoutes } from './admin-bank';
import { adminInsightsRoutes } from './admin-insights';
import { adminStatsRoutes } from './admin-stats';
import { readBytesLimited, readJsonLimited } from './http';
import { promoConfig, promoRoutes } from './promo';
import { signupPlanRoutes } from './signup-plan';
import { allowedQuestionIds, answerKey, checkableQuestion, getExam, mockTimeLimitSec, questionContext, revealOf } from './content';
import { countingD1 } from './counting-d1';
import { d1Read } from './db/session';
import { type Env, appleEnabled, appleWebEnabled, emailVerificationOn, firebaseWebConfig, googleEnabled, lineEnabled, phoneEnabled } from './env';
import { GUEST_INACTIVE_DAYS, cleanupGuests, isDryRun } from './guest-cleanup';
import { type Standings, leaderboards } from './leaderboard-do';
import { UNVERIFIED_DAYS, cleanupUnverified } from './unverified-cleanup';
import { kruRoutes } from './kru/routes';
import { cleanTag, countStep, isFunnelEvent } from './funnel';
import { NOTICE_CRON, type NoticeQueueMessage, handleNoticeQueue, runNoticeJob } from './notices';
import { SETTING_KEYS, type SettingKey, activeOfficialDates, activePricing, loadSettings, maxDevices, parseSetting, saveSetting as saveKruSetting } from './kru/settings';
import { QUESTION_REPORT_DAYS, listReports, saveReportCopy, tokenMatches } from './reports';
import { maintenanceOn, maintenanceResponse } from './maintenance';
import { type ScoredAttempt, type StoredAnswer, type UserProgress, isUserDeleted, kruObjectName } from './progress-do';
import { withSecurityHeaders } from './security-headers';
import { readTutorAnswer, tutorEnabled, tutorKey, tutorKeyName } from './tutor';
import type { TutorGenerator } from './tutor-do';
import { deleteAccount, deletionReceipt, finishPurges } from './user-deletion';

export { WeeklyLeaderboard } from './leaderboard-do';
export { UserProgress } from './progress-do';
export { TutorGenerator } from './tutor-do';

const JSON_MAX_BYTES = 64 * 1024;
const DAY_MS = 86_400_000;

/**
 * One Worker:
 * - static files (the Expo web export in ../app/dist: scripts, fonts, packs, icons) are served by
 *   Workers static assets *before* this code runs; the app's pages come through this code first
 *   (runWorkerFirst in cloudflare.config.ts) only so that maintenance mode can answer them, and
 *   are otherwise passed straight to the static assets;
 * - /api/auth/* is Better Auth (D1); the rest of /api/* is BeeReady's API (Hono), with each
 *   user's progress in their own UserProgress Durable Object.
 */
type AppEnv = { Bindings: Env };
const app = new Hono<AppEnv>().basePath('/api');

// A call to a deleted user's progress object (a request admitted just before the account was
// deleted, or a 5-minute session cookie cache on another device): the user is gone, so 401.
app.onError((err, c) => {
  if (isUserDeleted(err)) return c.json({ error: 'unauthorized' }, 401, noStore);
  if (err instanceof HTTPException) return err.getResponse();
  console.error(
    JSON.stringify({
      event: 'unhandled_error',
      method: c.req.method,
      path: c.req.path,
      error: err instanceof Error ? err.message : String(err),
    }),
  );
  return c.json({ error: 'internal_error' }, 500, noStore);
});

const ATTEMPT_KINDS: readonly AttemptKind[] = ['lesson', 'drill', 'placement', 'mock'];
/** A drill picks its questions from the whole practice pool: at most this many per set. */
const MAX_DRILL_ANSWERS = 20;

function progressNs(c: Context<AppEnv>): DurableObjectNamespace<UserProgress> {
  return progressOf(c.executionCtx as ExecutionContext);
}

function progressOf(ctx: ExecutionContext): DurableObjectNamespace<UserProgress> {
  return ctx.exports.UserProgress as unknown as DurableObjectNamespace<UserProgress>;
}

function tutorNs(c: Context<AppEnv>): DurableObjectNamespace<TutorGenerator> {
  return (c.executionCtx as ExecutionContext).exports.TutorGenerator as unknown as DurableObjectNamespace<TutorGenerator>;
}

function authFor(c: Context<AppEnv>, db?: D1Database, appleClientSecret?: string) {
  return createAuth(c.env, { db, progress: progressNs(c), appleClientSecret });
}

function normalizeAuthPath(path: string): string {
  return path.replace(/\/+/g, '/').replace(/\/+$/, '');
}

async function authForRequest(c: Context<AppEnv>, db?: D1Database) {
  const path = normalizeAuthPath(c.req.path);
  const needsAppleSecret =
    appleWebEnabled(c.env) &&
    (path === '/api/auth/sign-in/social' ||
      path === '/api/auth/callback/apple' ||
      (path === '/api/auth/native/start' && c.req.query('provider') === 'apple'));
  const appleClientSecret = needsAppleSecret ? await resolveAppleClientSecret(c.env) : undefined;
  return authFor(c, db, appleClientSecret);
}

function isAnonymous(user: object): boolean {
  return !!(user as { isAnonymous?: boolean | null }).isAnonymous;
}

const SESSION_COOKIE_RE = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/;

function hasSessionCookie(req: Request): boolean {
  const cookie = req.headers.get('cookie');
  return !!cookie && SESSION_COOKIE_RE.test(cookie);
}

function edgeCache(): Cache | null {
  return typeof caches !== 'undefined' && caches && 'default' in caches ? caches.default : null;
}

function waitUntil(c: Context<AppEnv>, promise: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(promise);
  } catch {
    // No ExecutionContext in standalone app.fetch() tests.
  }
}

/**
 * The signed-in user, or null. `fresh` skips the 5-minute session cookie cache and checks the
 * session in D1: every write uses it, so a device whose cookie cache outlives a deleted account (or
 * a signed-out session) cannot write data for that user. Reads may use the cache.
 */
async function requireSession(c: Context<AppEnv>, opts: { fresh?: boolean; db?: D1Database } = {}) {
  if (!hasSessionCookie(c.req.raw)) return null;
  if (opts.fresh) {
    const fast = await verifySessionFast(c.env, opts.db ?? c.env.DB, c.req.raw.headers);
    if (fast !== 'fallback') return fast;
  }
  return authFor(c, opts.db).api.getSession({
    headers: c.req.raw.headers,
    ...(opts.fresh ? { query: { disableCookieCache: true } } : {}),
  });
}

async function requireUser(c: Context<AppEnv>, opts: { fresh?: boolean; db?: D1Database } = {}) {
  return (await requireSession(c, opts))?.user ?? null;
}

const noStore = { 'Cache-Control': 'private, no-store' };
/**
 * A checked answer never changes for a given pack version, and it only repeats what this user was
 * just told, so the browser may keep it (never a shared cache): retrying a unit with the same
 * choices costs no request. One hour matches the browser cache of the packs themselves.
 */
const checkCache = { 'Cache-Control': 'private, max-age=3600' };
/**
 * The board: short, browser-only caching (never a shared cache, and per signed-in user). The app
 * adds its own attempt count to the URL, so a set it has just finished is never hidden by it. A
 * settled (final) week cannot change any more, so it is cached a little longer.
 */
const rankingCache = {
  open: { 'Cache-Control': 'private, max-age=30', Vary: 'Cookie' },
  final: { 'Cache-Control': 'private, max-age=300', Vary: 'Cookie' },
};

// The native app (React Native fetch) sends no Origin, and Better Auth refuses a cookie-bearing
// auth POST without one (sign-out and account switch always failed with 403). The app marks its
// requests with X-BR-Native; for those alone the Worker supplies the Origin it would have had.
// A browser page of another site cannot add a custom header without a CORS preflight (never
// granted), and a browser always sends its own Origin, so this does not loosen the browser check.
app.use('/auth/*', async (c, next) => {
  const needsNativeOrigin =
    c.req.method !== 'GET' &&
    c.req.method !== 'HEAD' &&
    !c.req.header('origin') &&
    c.req.header('x-br-native') === '1' &&
    c.req.header('sec-fetch-site') === undefined;
  const origCf = (c.req.raw as Request & { cf?: unknown }).cf;

  if (c.req.method === 'POST') {
    const read = await readBytesLimited(c.req.raw, JSON_MAX_BYTES);
    if (!read.ok) {
      return c.json({ error: read.tooLarge ? 'payload_too_large' : 'invalid_body' }, read.tooLarge ? 413 : 400, noStore);
    }
    const headers = new Headers(c.req.raw.headers);
    if (needsNativeOrigin) headers.set('origin', new URL(c.env.BETTER_AUTH_URL).origin);
    headers.delete('content-encoding');
    headers.set('content-length', String(read.bytes.byteLength));
    const nextReq = new Request(c.req.raw.url, {
      method: c.req.raw.method,
      headers,
      body: read.bytes.byteLength > 0 ? read.bytes : undefined,
    });
    if (origCf) Object.defineProperty(nextReq, 'cf', { value: origCf, configurable: true });
    c.req.raw = nextReq;
  } else if (needsNativeOrigin) {
    const headers = new Headers(c.req.raw.headers);
    headers.set('origin', new URL(c.env.BETTER_AUTH_URL).origin);
    const nextReq = new Request(c.req.raw, { headers });
    if (origCf) Object.defineProperty(nextReq, 'cf', { value: origCf, configurable: true });
    c.req.raw = nextReq;
  }
  await next();
});

// Defense in depth: Better Auth only checks Origin when cookies are present, so a cross-site page
// could POST someone else's ID token (login CSRF). Browsers always send Origin on fetch POSTs.
// Additionally (WSEC-23), any cookie-bearing non-GET/HEAD call outside /api/auth/* must prove
// same-origin via matching Origin, Sec-Fetch-Site: same-origin, or X-BR-Native: 1.
app.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.path !== '/api/billing/webhook') {
    const appOrigin = new URL(c.env.BETTER_AUTH_URL).origin;
    const origin = c.req.header('origin');
    const secFetchSite = c.req.header('sec-fetch-site');
    const isAppleFormPostCallback =
      c.req.method === 'POST' &&
      c.req.path === '/api/auth/callback/apple' &&
      appleWebEnabled(c.env) &&
      (!origin || origin === 'https://appleid.apple.com');
    if (!isAppleFormPostCallback) {
      if (origin && origin !== appOrigin) {
        return c.json({ error: 'invalid_origin' }, 403);
      }
      if (secFetchSite === 'cross-site') {
        return c.json({ error: 'cross_site_forbidden' }, 403);
      }
      if (
        c.req.header('cookie') &&
        !c.req.path.startsWith('/api/auth/') &&
        origin !== appOrigin &&
        secFetchSite !== 'same-origin' &&
        c.req.header('x-br-native') !== '1'
      ) {
        return c.json({ error: 'missing_origin' }, 403);
      }
    }
  }
  await next();
});

// Every guest sign-up creates a D1 user: limit it per client IP (Workers rate-limit binding).
// All auth rate limiters and Content-Type enforcement live in the unified /auth/* middleware below.

billingRoutes(app, async (c, opts) => {
  const user = await requireUser(c, opts);
  return user as { id: string; email: string; name?: string | null; isAnonymous?: boolean | null } | null;
});

promptpayRoutes(app, async (c, opts) => (await requireUser(c, opts)) as { id: string; email: string; isAnonymous?: boolean | null } | null);
passSlipRoutes(app, async (c, opts) => (await requireUser(c, opts)) as { id: string; email: string; isAnonymous?: boolean | null } | null);

promoRoutes(app, async (c, opts) => (await requireUser(c, opts)) as { id: string; email: string; isAnonymous?: boolean | null } | null);
signupPlanRoutes(app, async (c, opts) => (await requireUser(c, opts)) as { id: string; email: string; isAnonymous?: boolean | null } | null);

accessRoutes(
  app,
  async (c, opts) => (await requireUser(c, opts)) as { id: string; email: string; isAnonymous?: boolean | null } | null,
  (c, userId, day) => progressNs(c).getByName(userId).questionsOn(day),
);

freeRoundRoutes(app);

adminStatsRoutes(app);
adminInsightsRoutes(app);
adminBankRoutes(app);
adminLearnerRoutes(app, progressNs);
adminSlipRoutes(app);

async function peekAuthEmail(c: Context<AppEnv>): Promise<string | null> {
  const peek = await readJsonLimited<{ email?: unknown }>(c.req.raw.clone(), JSON_MAX_BYTES);
  if (!peek.ok || typeof peek.data?.email !== 'string') return null; // Better Auth refuses it on its own
  const email = peek.data.email.trim().toLowerCase();
  if (email.length === 0 || email.length > 254) return null;
  return email;
}

async function mailAddressAllowed(c: Context<AppEnv>, kind: string, email?: string | null): Promise<boolean> {
  const addr = email === undefined ? await peekAuthEmail(c) : email;
  if (!addr) return true;
  return (await c.env.EXPORT_LIMIT.limit({ key: `${kind}-addr:${addr}` })).success;
}

// Unified /auth/* Content-Type enforcement and rate limiting keyed on normalized path so trailing
// slashes or duplicate slashes can never bypass limits.
app.use('/auth/*', async (c, next) => {
  const path = normalizeAuthPath(c.req.path).toLowerCase();
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const tooMany = () => c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });

  if (c.req.method === 'POST') {
    const ct = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    const isAppleCallback = path === '/api/auth/callback/apple';
    const isEmptyBody = c.req.header('content-length') === '0';
    const allowEmptyNoCt =
      isEmptyBody &&
      !ct &&
      (path === '/api/auth/sign-in/anonymous' || path === '/api/auth/sign-out');
    if (!isAppleCallback && !allowEmptyNoCt && ct !== 'application/json') {
      return c.json({ error: 'unsupported_media_type' }, 415, noStore);
    }

    switch (path) {
      case '/api/auth/sign-in/anonymous': {
        if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: ip })).success) return tooMany();
        break;
      }
      // Email sign-up and sign-in (the ครูผู้ช่วย register page): each sign-up creates a D1 user and
      // each sign-in costs a password hash, so both share the per-IP limit of guest sign-up.
      case '/api/auth/sign-up/email': {
        if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `email:${ip}` })).success) return tooMany();
        // One address gets at most 3 verification mails a minute from any number of IPs.
        const email = await peekAuthEmail(c);
        if (!(await mailAddressAllowed(c, 'verify', email))) return tooMany();
        break;
      }
      case '/api/auth/sign-in/email': {
        if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `email:${ip}` })).success) return tooMany();
        const email = await peekAuthEmail(c);
        if (email) {
          // Stricter per-email login throttle (10/min via BILLING_LIMIT).
          if (!(await c.env.BILLING_LIMIT.limit({ key: `email-addr:${email}` })).success) return tooMany();
          // When email verification is enabled, sendOnSignIn sends verification mails for unverified accounts.
          if (emailVerificationOn(c.env) && !(await mailAddressAllowed(c, 'verify', email))) return tooMany();
        }
        break;
      }
      case '/api/auth/send-verification-email': {
        if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `verify:${ip}` })).success) return tooMany();
        // One address gets at most 3 of these mails a minute, from any number of IPs: the wait shown on
        // the page is only the browser's, and a script could otherwise fill someone's inbox.
        if (!(await mailAddressAllowed(c, 'verify'))) return tooMany();
        break;
      }
      case '/api/auth/request-password-reset': {
        if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `pwreset:${ip}` })).success) return tooMany();
        // One address gets at most 3 of these mails a minute, from any number of IPs: the wait shown on
        // the page is only the browser's, and a script could otherwise fill someone's inbox.
        if (!(await mailAddressAllowed(c, 'pwreset'))) return tooMany();
        break;
      }
      case '/api/auth/reset-password': {
        if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `pwreset-submit:${ip}` })).success) return tooMany();
        break;
      }
      case '/api/auth/change-password': {
        if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `pwchange:${ip}` })).success) return tooMany();
        if (c.req.header('cookie')) {
          const user = await requireUser(c);
          if (user && !(await c.env.BILLING_LIMIT.limit({ key: `pwchange-user:${user.id}` })).success) return tooMany();
        }
        break;
      }
      case '/api/auth/sign-in/social': {
        if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `social:${ip}` })).success) return tooMany();
        break;
      }
      case '/api/auth/phone/firebase': {
        if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `phone:${ip}` })).success) return tooMany();
        break;
      }
      case '/api/auth/line/liff': {
        if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `liff:${ip}` })).success) return tooMany();
        break;
      }
      case '/api/auth/native/exchange': {
        if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `native-ex:${ip}` })).success) return tooMany();
        break;
      }
    }
  } else if (c.req.method === 'GET' && path === '/api/auth/native/start') {
    if (!(await c.env.GUEST_SIGNUP_LIMIT.limit({ key: `native-start:${ip}` })).success) return tooMany();
  }

  await next();
});

const NATIVE_STATE_COOKIE = 'beeready_native_state';

function readCookieValue(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    return part.slice(eq + 1).trim() || null;
  }
  return null;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function randomHexNonce(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Native iOS/Android OAuth start (ASWebAuthenticationSession / Chrome Custom Tabs):
// starts Better Auth's social OAuth flow, requires S256 PKCE (`code_challenge`), binds the
// callback and challenge to a CSRF state cookie, and forwards all Set-Cookie state headers onto the 302.
app.get('/auth/native/start', async (c) => {
  const provider = c.req.query('provider');
  if (provider !== 'google' && provider !== 'line' && provider !== 'apple') {
    return c.redirect('beeready://auth-callback?error=invalid_provider', 302);
  }
  const codeChallenge = c.req.query('code_challenge') ?? '';
  const codeChallengeMethod = c.req.query('code_challenge_method') ?? '';
  if (codeChallengeMethod !== 'S256' || !isValidCodeChallenge(codeChallenge)) {
    return c.redirect('beeready://auth-callback?error=invalid_pkce', 302);
  }
  const enabled =
    provider === 'google'
      ? googleEnabled(c.env)
      : provider === 'line'
        ? lineEnabled(c.env)
        : appleWebEnabled(c.env);
  if (!enabled) {
    return c.redirect('beeready://auth-callback?error=provider_disabled', 302);
  }
  const nonce = randomHexNonce();
  const secure = c.env.BETTER_AUTH_URL.startsWith('https:') ? '; Secure' : '';
  try {
    const auth = await authForRequest(c);
    const authRes = await auth.api.signInSocial({
      body: {
        provider,
        callbackURL: `/api/auth/native/complete?ns=${nonce}`,
        errorCallbackURL: `/api/auth/native/complete?error=1&ns=${nonce}`,
        disableRedirect: true,
      },
      headers: c.req.raw.headers,
      asResponse: true,
    });
    const data = (await authRes.json().catch(() => null)) as { url?: string } | null;
    if (!authRes.ok || !data?.url) {
      return c.redirect('beeready://auth-callback?error=signin_failed', 302);
    }
    const headers = new Headers({
      Location: data.url,
      'Cache-Control': 'private, no-store',
    });
    const setCookies = typeof authRes.headers.getSetCookie === 'function' ? authRes.headers.getSetCookie() : [];
    for (const cookie of setCookies) headers.append('Set-Cookie', cookie);
    if (setCookies.length === 0) {
      const single = authRes.headers.get('set-cookie');
      if (single) headers.append('Set-Cookie', single);
    }
    headers.append(
      'Set-Cookie',
      `${NATIVE_STATE_COOKIE}=${nonce}.${codeChallenge}; HttpOnly; SameSite=Lax; Path=/api/auth/native/complete; Max-Age=300${secure}`,
    );
    return new Response(null, { status: 302, headers });
  } catch {
    return c.redirect('beeready://auth-callback?error=signin_failed', 302);
  }
});

// Native iOS/Android OAuth callback: verifies the CSRF state cookie, trades the temporary browser
// session for a single-use 120s PKCE-bound handoff code, deletes the temporary session row (marking its
// device_log entry ended), and redirects back to `beeready://auth-callback?code=...`.
app.get('/auth/native/complete', async (c) => {
  const noCacheHeaders = new Headers({ 'Cache-Control': 'private, no-store' });
  const secure = c.env.BETTER_AUTH_URL.startsWith('https:') ? '; Secure' : '';
  const clearStateCookie = () => {
    noCacheHeaders.append(
      'Set-Cookie',
      `${NATIVE_STATE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/auth/native/complete; Max-Age=0${secure}`,
    );
  };
  const clearCookies = () => {
    for (const name of [
      '__Secure-better-auth.session_token',
      'better-auth.session_token',
      '__Secure-better-auth.session_data',
      'better-auth.session_data',
    ]) {
      noCacheHeaders.append('Set-Cookie', `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${name.startsWith('__Secure-') ? '; Secure' : ''}`);
    }
    clearStateCookie();
  };
  const cookieState = readCookieValue(c.req.header('cookie'), NATIVE_STATE_COOKIE);
  const dotIdx = cookieState ? cookieState.indexOf('.') : -1;
  const cookieNonce = dotIdx > 0 ? cookieState!.slice(0, dotIdx) : '';
  const cookieChallenge = dotIdx > 0 ? cookieState!.slice(dotIdx + 1) : '';
  const queryState = c.req.query('ns') ?? '';
  if (
    !cookieNonce ||
    !queryState ||
    !constantTimeEqual(cookieNonce, queryState) ||
    !isValidCodeChallenge(cookieChallenge)
  ) {
    // L9: on state mismatch, clear only the native state cookie — never log out an existing browser session.
    clearStateCookie();
    noCacheHeaders.set('Location', 'beeready://auth-callback?error=invalid_state');
    return new Response(null, { status: 302, headers: noCacheHeaders });
  }
  if (c.req.query('error')) {
    clearCookies();
    noCacheHeaders.set('Location', 'beeready://auth-callback?error=signin_failed');
    return new Response(null, { status: 302, headers: noCacheHeaders });
  }
  const session = await requireSession(c, { fresh: true });
  if (!session || isAnonymous(session.user)) {
    clearCookies();
    noCacheHeaders.set('Location', 'beeready://auth-callback?error=signin_failed');
    return new Response(null, { status: 302, headers: noCacheHeaders });
  }
  const now = Date.now();
  const code = await mintNativeAuthCode(c.env.DB, session.user.id, now, cookieChallenge);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM session WHERE id = ?1').bind(session.session.id),
    c.env.DB.prepare(
      `UPDATE device_log SET ended_at = ?2, ended_by = 'native_handoff'
       WHERE id = ?1 AND user_id = ?3 AND ended_at IS NULL`,
    ).bind(session.session.id, now, session.user.id),
  ]);
  clearCookies();
  noCacheHeaders.set('Location', `beeready://auth-callback?code=${code}`);
  return new Response(null, { status: 302, headers: noCacheHeaders });
});

app.on(['GET', 'POST'], '/auth/*', async (c) => (await authForRequest(c)).handler(c.req.raw));

function featuresCacheKey(env: Env): Request {
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const ph = posthogConfig(env);
  const fb = firebaseWebConfig(env);
  const q = new URLSearchParams({
    g: googleEnabled(env) ? '1' : '0',
    l: lineEnabled(env) ? '1' : '0',
    p: phoneEnabled(env) ? '1' : '0',
    a: appleEnabled(env) ? '1' : '0',
    aw: appleWebEnabled(env) ? '1' : '0',
    t: tutorEnabled(env) ? '1' : '0',
    ev: emailVerificationOn(env) ? '1' : '0',
    ph: ph ? `${ph.host}|${ph.key}` : '',
    fb: fb ? fb.projectId : '',
  });
  return new Request(`${origin}/__edge/features?${q.toString()}`);
}

function publicConfigCacheKey(env: Env): Request {
  return new Request(`${new URL(env.BETTER_AUTH_URL).origin}/__edge/public-config`);
}

// Anonymous funnel step counts (src/funnel.ts): no cookie, no id, no address is stored.
app.post('/funnel', async (c) => {
  const { success } = await c.env.ANSWER_CHECK_LIMIT.limit({ key: `funnel:${c.req.header('cf-connecting-ip') ?? 'local'}` });
  if (!success) return c.body(null, 429);
  const parsed = await readJsonLimited<{ event?: unknown; ref?: unknown }>(c.req.raw, 512);
  if (!parsed.ok || !parsed.data || !isFunnelEvent(parsed.data.event)) return c.body(null, 400);
  const event = parsed.data.event;
  const ref = cleanTag(parsed.data.ref);
  waitUntil(
    c,
    countStep(c.env.DB, event, ref).catch((e: unknown) =>
      console.error(JSON.stringify({ event: 'funnel_count_failed', error: String(e) })),
    ),
  );
  return c.body(null, 204, { 'Cache-Control': 'no-store' });
});

// The ครูผู้ช่วย app (src/kru/routes.ts).
app.route(
  '/kru',
  kruRoutes({
    user: (c, opts) => requireUser(c, opts),
    userSession: async (c, opts) => {
      const session = await requireSession(c, opts);
      return session ? { user: session.user, sessionId: session.session.id } : null;
    },
    isSessionEvicted,
    listSessions: listUserSessions,
    revokeSession: revokeUserSession,
    progress: progressOf,
  }),
);

const publicEdgeHeaders = { 'Cache-Control': 'public, max-age=60', 'CDN-Cache-Control': 'max-age=60' };

app.get('/features', async (c) => {
  const cache = edgeCache();
  const key = cache ? featuresCacheKey(c.env) : null;
  if (cache && key) {
    const hit = await cache.match(key);
    if (hit) {
      const headers = new Headers(hit.headers);
      headers.set('Cache-Control', 'public, max-age=60');
      headers.set('CDN-Cache-Control', 'max-age=60');
      return new Response(hit.body, { status: 200, headers });
    }
  }
  // The device limit is an admin setting: the signed-out popup and sign-in toast name it.
  await loadSettings(d1Read(c.env) as D1Database).catch(() => undefined);
  const body: FeaturesResponse = {
    google: googleEnabled(c.env),
    line: lineEnabled(c.env),
    phone: phoneEnabled(c.env),
    apple: appleEnabled(c.env),
    appleWeb: appleWebEnabled(c.env),
    firebase: firebaseWebConfig(c.env),
    tutor: tutorEnabled(c.env),
    emailVerification: emailVerificationOn(c.env),
    env: new URL(c.env.BETTER_AUTH_URL).hostname,
    maxDevices: maxDevices(),
    posthog: posthogConfig(c.env),
  };
  const res = c.json(body, 200, publicEdgeHeaders);
  if (cache && key) waitUntil(c, cache.put(key, res.clone()).catch(() => undefined));
  return res;
});

app.get('/public-config', async (c) => {
  const cache = edgeCache();
  const key = cache ? publicConfigCacheKey(c.env) : null;
  if (cache && key) {
    const hit = await cache.match(key);
    if (hit) {
      const headers = new Headers(hit.headers);
      headers.set('Cache-Control', 'public, max-age=60');
      headers.set('CDN-Cache-Control', 'max-age=60');
      return new Response(hit.body, { status: 200, headers });
    }
  }
  await loadSettings(d1Read(c.env) as D1Database).catch(() => undefined);
  const body: PublicConfigResponse = {
    officialDates: activeOfficialDates(),
    pricing: activePricing(),
    trialDays: promoConfig(c.env).trialDays,
    maxDevices: maxDevices(),
    passPct: KRU_CATALOG.passPct,
    freeRoundSize: FREE_ROUND_QUESTIONS,
  };
  const res = c.json(body, 200, publicEdgeHeaders);
  if (cache && key) waitUntil(c, cache.put(key, res.clone()).catch(() => undefined));
  return res;
});

app.get('/me', async (c) => {
  if (!hasSessionCookie(c.req.raw)) {
    return c.json({ user: null } satisfies MeResponse, 200, noStore);
  }
  const { db, count } = countingD1(c.env.DB);
  const session = await authFor(c, db).api.getSession({ headers: c.req.raw.headers });
  const body: MeResponse = session
    ? {
        user: {
          id: session.user.id,
          name: session.user.name,
          image: session.user.image ?? null,
          isAnonymous: !!(session.user as { isAnonymous?: boolean | null }).isAnonymous,
        },
        sessionSource: count() === 0 ? 'cookie-cache' : 'database',
      }
    : { user: null };
  return c.json(body, 200, noStore);
});

/**
 * The learner's pseudonymous analytics ID. The app asks for it only after the learner accepted
 * analytics (ยอมรับทั้งหมด), and sends PostHog this ID, never the user ID, email or name. It is
 * derived from a seed kept in the user's Durable Object, which moves with the guest's progress when
 * they sign in with Google, so the ID (and the funnels) stay the same.
 */
app.get('/analytics/id', async (c) => {
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const res = await progressNs(c).getByName(user.id).analyticsSeed(user.id);
  if ('error' in res) return c.json({ error: 'session_moved' }, 401, noStore);
  const body: AnalyticsIdResponse = { id: await analyticsId(c.env.BETTER_AUTH_SECRET, res.seed), userId: user.id };
  return c.json(body, 200, noStore);
});

app.get('/progress', async (c) => {
  const user = await requireUser(c);
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const now = Date.now();
  const [summary, access] = await Promise.all([
    progressNs(c).getByName(user.id).getSummary(user.id, now),
    paywallOn(c.env)
      ? accessOf({
          env: c.env,
          user: user as { id: string; email: string; isAnonymous?: boolean | null },
          now,
          usedToday: async () => 0,
        })
      : Promise.resolve(null),
  ]);
  if (access?.analysisLocked) {
    return c.json({ ...summary, topics: [], readiness: null, recentMocks: [] }, 200, noStore);
  }
  return c.json(summary, 200, noStore);
});

app.put('/profile', async (c) => {
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const parsed = await readJsonLimited(c.req.raw, JSON_MAX_BYTES);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid_profile' }, parsed.tooLarge ? 413 : 400, noStore);
  const profile = parseProfile(parsed.data);
  if (!profile) return c.json({ error: 'invalid_profile' }, 400, noStore);
  const summary = await progressNs(c).getByName(user.id).saveProfile(user.id, profile, Date.now());
  // A guest being moved to (or already moved to) an account: the app saves it to the account.
  if ('error' in summary) return c.json({ error: 'session_moved' }, 401, noStore);
  return c.json(summary, 200, noStore);
});

/**
 * Practice-mode feedback for one answer: whether it is right, the right choice and the explanation.
 * The browser's packs have no answers, so this is the only way to learn one before a set is sent,
 * and it answers practice questions only (never a mock exam's). Rate-limited per user.
 */
app.get('/check', async (c) => {
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const { success } = await c.env.ANSWER_CHECK_LIMIT.limit({ key: user.id });
  if (!success) return c.json({ error: 'too_many_checks' }, 429, { ...noStore, 'Retry-After': '60' });
  const question = checkableQuestion(c.req.query('q') ?? '');
  if (!question) return c.json({ error: 'not_checkable' }, 404, noStore);
  const raw = c.req.query('c') ?? '';
  const choice = /^\d{1,2}$/.test(raw) ? Number(raw) : -1;
  if (choice < 0 || choice >= question.choices.length) return c.json({ error: 'invalid_choice' }, 400, noStore);
  const now = Date.now();
  let limit: number | null = null;
  if (paywallOn(c.env)) {
    const access = await accessOf({
      env: c.env,
      user: user as { id: string; email: string; isAnonymous?: boolean | null },
      now,
      usedToday: async () => 0,
    });
    if (!access.entitled) limit = access.dailyLimit;
  }
  // Check quota (when on the free tier) and record the reveal in one UserProgress RPC.
  // A deleted user's object refuses the call (USER_DELETED): there is no learner, so 401 (app.onError).
  try {
    const allowed = await progressNs(c).getByName(user.id).consumeAndRevealCheck(bangkokDay(now), question.id, limit, now);
    if (!allowed && limit !== null) return c.json({ error: 'daily_limit', limit }, 402, noStore);
  } catch (e) {
    if (isUserDeleted(e)) throw e;
    if (limit !== null) throw e;
    console.log(JSON.stringify({ event: 'reveal_record_failed', questionId: question.id }));
  }
  const body: CheckResponse = {
    questionId: question.id,
    choice,
    correct: choice === question.answerIndex,
    answerIndex: question.answerIndex,
    explanation: question.explanation,
  };
  return c.json(body, 200, checkCache);
});

app.post('/attempts', async (c) => {
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const { success } = await c.env.ANSWER_CHECK_LIMIT.limit({ key: `attempts:${user.id}` });
  if (!success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
  const parsed = await readJsonLimited<AttemptRequest>(c.req.raw, JSON_MAX_BYTES);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid_body' }, parsed.tooLarge ? 413 : 400, noStore);
  const body = parsed.data;
  const now = Date.now();
  const result = scoreRequest(body, now);
  if ('error' in result) return c.json({ error: result.error }, 400, noStore);
  // Free tier (only when PAYWALL is on): no full mocks, and a daily question limit. Placement is always open.
  // Enforced inside UserProgress.recordAttempt AFTER the duplicate check so retries never fail 402.
  const kind = result.attempt.kind;
  const stub = progressNs(c).getByName(user.id);
  let recordOpts: { enforceDailyLimit?: number; quotaDay?: string; locked?: boolean } | undefined;
  if (kind !== 'placement' && paywallOn(c.env)) {
    const access = await accessOf({
      env: c.env,
      user: user as { id: string; email: string; isAnonymous?: boolean | null },
      now,
      usedToday: async () => 0,
    });
    if (!access.entitled) {
      recordOpts =
        kind === 'mock'
          ? { locked: true }
          : { enforceDailyLimit: access.dailyLimit, quotaDay: bangkokDay(now) };
    }
  }
  const saved = await stub.recordAttempt(user.id, result.attempt, now, recordOpts);
  // A guest being moved to their account: the app checks its session and sends the set again.
  if ('error' in saved && saved.error === 'moved') return c.json({ error: 'session_moved' }, 401, noStore);
  if ('error' in saved) {
    if (saved.error === 'locked') return c.json({ error: 'locked', feature: 'mock' }, 402, noStore);
    if (saved.error === 'daily_limit') return c.json({ error: 'daily_limit', limit: saved.limit, used: saved.used }, 402, noStore);
    return c.json({ error: saved.error }, 409, noStore);
  }
  const { storedAnswers, ...publicSaved } = saved;
  // Mock exams and placement get no feedback until submit, and the browser cannot score them: send
  // the scored questions with their answers now that the set is in. On duplicate retries, rebuild
  // the review from the stored answers (never from this request's answers, closing the key leak).
  const response: RecordAttemptResponse = SERVER_SCORED_KINDS.includes(result.attempt.kind)
    ? {
        ...publicSaved,
        review: saved.duplicate ? reviewOfStoredAnswers(storedAnswers ?? []) : reviewOf(result.attempt),
      }
    : publicSaved;
  return c.json(response, saved.duplicate ? 200 : 201, noStore);
});

app.post('/reports', async (c) => {
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const { success } = await c.env.ANSWER_CHECK_LIMIT.limit({ key: `report:${user.id}` });
  if (!success) return c.json({ error: 'too_many_reports' }, 429, { ...noStore, 'Retry-After': '60' });
  const parsed = await readJsonLimited<ReportRequest>(c.req.raw, JSON_MAX_BYTES);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid_report' }, parsed.tooLarge ? 413 : 400, noStore);
  const body = parsed.data;
  if (
    !body ||
    typeof body.questionId !== 'string' ||
    !answerKey.has(body.questionId) ||
    !(REPORT_REASONS as readonly string[]).includes(body.reason) ||
    (body.reason === 'ai-tutor' && !isTutorKind(body.tutorKind))
  ) {
    return c.json({ error: 'invalid_report' }, 400, noStore);
  }
  const userNote = typeof body.note === 'string' ? body.note.slice(0, 500) : null;
  // An AI tutor report says which text (explain or example), so an editor knows which one to check.
  const note = body.reason === 'ai-tutor' ? `tutor:${body.tutorKind}${userNote ? ` ${userNote}` : ''}` : userNote;
  const report = { id: crypto.randomUUID(), questionId: body.questionId, reason: body.reason, note, createdAt: Date.now() };
  const outcome = await progressNs(c).getByName(user.id).addReport(report);
  if (outcome === 'limited') return c.json({ error: 'too_many_reports' }, 429, noStore);
  // Structured log, once per user and question (no user ID and no free-text note, WSEC-16).
  if (outcome === 'created') {
    console.log(JSON.stringify({ event: 'question_report', id: report.id, questionId: report.questionId, reason: report.reason, createdAt: report.createdAt }));
    // The admin's inbox copy has no user ID. A failure here never fails the learner's report.
    waitUntil(
      c,
      saveReportCopy(c.env.DB, report).catch((e: unknown) =>
        console.error(JSON.stringify({ event: 'question_report_copy_failed', error: String(e) })),
      ),
    );
  }
  return c.json({ ok: true, userId: user.id }, outcome === 'created' ? 201 : 200, noStore);
});

/**
 * The AI tutor: "อธิบายเพิ่ม" (kind "explain") or "ยกตัวอย่าง" (kind "example") for one question.
 * - Off (503) unless the ANTHROPIC_API_KEY secret is set; /api/features tells the app.
 * - Only for a question whose answer this user has been shown (checked, or in a submitted mock or placement):
 *   the text explains the answer, so it must never come before the answer (403 otherwise).
 * - Free and unlimited for real use, with burst limits: per user, and per IP for guests (a script
 *   can create 30 guests a minute from one IP).
 * - One text per question, pack version, kind and prompt version, shared by every learner: read from
 *   D1, or generated once by that key's TutorGenerator object (concurrent first requests wait for
 *   the same generation).
 */
app.post('/tutor', async (c) => {
  if (!tutorEnabled(c.env)) return c.json({ error: 'tutor_disabled' }, 503, noStore);
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  if (isAnonymous(user)) {
    const ip = c.req.header('cf-connecting-ip') ?? 'local';
    const { success } = await c.env.TUTOR_IP_LIMIT.limit({ key: ip });
    if (!success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
  }
  const { success } = await c.env.TUTOR_USER_LIMIT.limit({ key: user.id });
  if (!success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });

  const parsed = await readJsonLimited<{ questionId?: unknown; kind?: unknown }>(c.req.raw, JSON_MAX_BYTES);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid_request' }, parsed.tooLarge ? 413 : 400, noStore);
  const body = parsed.data;
  if (!body || typeof body.questionId !== 'string' || !isTutorKind(body.kind)) {
    return c.json({ error: 'invalid_request' }, 400, noStore);
  }
  const { kind } = body;
  const ctx = questionContext(body.questionId);
  if (!ctx) return c.json({ error: 'unknown_question' }, 404, noStore);
  if (!(await progressNs(c).getByName(user.id).hasRevealed(ctx.question.id))) {
    return c.json({ error: 'answer_not_checked' }, 403, noStore);
  }

  const key = tutorKey(ctx, kind);
  let text = await readTutorAnswer(c.env.DB, key);
  if (text === null) {
    const result = await tutorNs(c).getByName(tutorKeyName(key)).answer(ctx.question.id, kind);
    if ('error' in result) {
      if (result.error === 'tutor_disabled') return c.json({ error: 'tutor_disabled' }, 503, noStore);
      return c.json({ error: 'tutor_unavailable' }, 502, noStore);
    }
    text = result.text;
  }
  const response: TutorResponse = { questionId: ctx.question.id, kind, text };
  return c.json(response, 200, noStore);
});

/**
 * The reports inbox feed for the admin studio: newest first, no user IDs. Bearer REPORTS_READ_TOKEN;
 * without that secret the route does not exist (404).
 */
app.get('/admin/reports', async (c) => {
  const token = c.env.REPORTS_READ_TOKEN;
  if (!token) return c.json({ error: 'not_found' }, 404, noStore);
  if (!(await tokenMatches(c.req.header('authorization'), token))) return c.json({ error: 'unauthorized' }, 401, noStore);
  const since = Number(c.req.query('since'));
  return c.json({ reports: await listReports(c.env.DB, Number.isFinite(since) && since > 0 ? since : 0) }, 200, noStore);
});

/**
 * PUT /api/admin/kru-settings { key, value }: the admin pushes settings (requires
 * SETTINGS_WRITE_TOKEN; 404 without it).
 */
app.put('/admin/kru-settings', async (c) => {
  const token = c.env.SETTINGS_WRITE_TOKEN;
  if (!token) return c.json({ error: 'not_found' }, 404, noStore);
  if (!(await tokenMatches(c.req.header('authorization'), token))) return c.json({ error: 'unauthorized' }, 401, noStore);
  const parsed = await readJsonLimited<{ key?: unknown; value?: unknown }>(c.req.raw, JSON_MAX_BYTES);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid' }, parsed.tooLarge ? 413 : 400, noStore);
  const body = parsed.data;
  const key = body?.key;
  if (typeof key !== 'string' || !(SETTING_KEYS as readonly string[]).includes(key) || !parseSetting(key, body?.value)) {
    return c.json({ error: 'invalid' }, 400, noStore);
  }
  await saveKruSetting(c.env.DB, key as SettingKey, body!.value);
  const cache = edgeCache();
  if (cache) {
    waitUntil(
      c,
      Promise.all([cache.delete(featuresCacheKey(c.env)), cache.delete(publicConfigCacheKey(c.env))]).catch(() => undefined),
    );
  }
  return c.json({ ok: true }, 200, noStore);
});

app.post('/progress/reset', async (c) => {
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  // The weekly-league ledger stays (see UserProgress.erase): a reset cannot earn ranked XP again.
  const result = await progressNs(c).getByName(user.id).erase({ keepRanking: true });
  if ('error' in result) return c.json({ error: 'session_moved' }, 401, noStore);
  return c.json({ ok: true }, 200, noStore);
});

type SettledRankingSlice = { players: number; top: Standings['top'] };
const settledRankingMemory = new Map<string, SettledRankingSlice>();
const MAX_SETTLED_RANKING_CACHE = 8;

function rememberSettledRanking(week: string, slice: SettledRankingSlice) {
  if (settledRankingMemory.has(week)) settledRankingMemory.delete(week);
  else if (settledRankingMemory.size >= MAX_SETTLED_RANKING_CACHE) {
    const oldest = settledRankingMemory.keys().next().value;
    if (oldest !== undefined) settledRankingMemory.delete(oldest);
  }
  settledRankingMemory.set(week, slice);
}

/**
 * The weekly XP league: the top 50 of the current or previous Bangkok week, the caller's own place
 * (even outside the top 50) and the time left. Names only: no user ID, email or Google name.
 */
app.get('/ranking', async (c) => {
  const user = await requireUser(c, { db: d1Read(c.env) as D1Database });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const which = (c.req.query('week') ?? 'current') as RankingWeekParam;
  if (!RANKING_WEEKS.includes(which)) return c.json({ error: 'invalid_week' }, 400, noStore);
  const now = Date.now();
  const current = weekIdOf(now);
  const week = which === 'current' ? current : previousWeekId(current);
  const board = leaderboards(c.executionCtx.exports).getByName(week);

  if (weekFinal(week, now)) {
    const cache = edgeCache();
    const origin = new URL(c.env.BETTER_AUTH_URL).origin;
    const cacheKey = cache ? new Request(`${origin}/__edge/ranking/${week}`) : null;
    let slice = settledRankingMemory.get(week) ?? null;
    if (!slice && cache && cacheKey) {
      const hit = await cache.match(cacheKey);
      if (hit) {
        slice = (await hit.json().catch(() => null)) as SettledRankingSlice | null;
        if (slice) rememberSettledRanking(week, slice);
      }
    }
    let standings: Standings;
    if (slice) {
      // Settled week: read only the caller's `me` slice (limit 1) and verify player count matches.
      const mine = await board.standings(week, user.id, 1);
      if (mine.players === slice.players) {
        const meRank = mine.me?.rank ?? null;
        standings = {
          players: slice.players,
          top: slice.top.map((r) => ({ ...r, me: meRank !== null && r.rank === meRank })),
          me: mine.me,
        };
      } else {
        standings = await board.standings(week, user.id, RANKING_TOP);
        const freshSlice: SettledRankingSlice = {
          players: standings.players,
          top: standings.top.map((r) => ({ ...r, me: false })),
        };
        rememberSettledRanking(week, freshSlice);
        if (cache && cacheKey) {
          waitUntil(
            c,
            cache
              .put(
                cacheKey,
                new Response(JSON.stringify(freshSlice), {
                  status: 200,
                  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
                }),
              )
              .catch(() => undefined),
          );
        }
      }
    } else {
      standings = await board.standings(week, user.id, RANKING_TOP);
      const freshSlice: SettledRankingSlice = {
        players: standings.players,
        top: standings.top.map((r) => ({ ...r, me: false })),
      };
      rememberSettledRanking(week, freshSlice);
      if (cache && cacheKey) {
        waitUntil(
          c,
          cache
            .put(
              cacheKey,
              new Response(JSON.stringify(freshSlice), {
                status: 200,
                headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
              }),
            )
            .catch(() => undefined),
        );
      }
    }
    const { body, headers } = rankingBody(week, now, standings, standings.me?.name ?? nicknameFor(user.id));
    return c.json(body, 200, headers);
  }

  // Sends this user's queued XP and name first, so a set they just finished (also one just before
  // Monday 00:00, for the previous week) is on the board they see.
  const { name } = await progressNs(c).getByName(user.id).prepareRanking(user.id);
  const standings = await board.standings(week, user.id, RANKING_TOP);
  const { body, headers } = rankingBody(week, now, standings, name);
  return c.json(body, 200, headers);
});

/** GET /api/ranking's body and caching for a week's standings read at `now` (exported for tests). */
export function rankingBody(
  week: string,
  now: number,
  standings: Standings,
  name: string,
): { body: RankingResponse; headers: Record<string, string> } {
  const range = weekRange(week);
  const final = weekFinal(week, now);
  const body: RankingResponse = {
    week: { id: week, startsAt: range.start, endsAt: range.end, final },
    msLeft: Math.max(0, range.end - now),
    dailyCap: RANKING_DAILY_XP_CAP,
    players: standings.players,
    top: standings.top,
    me: standings.me
      ? { rank: standings.me.rank, xp: standings.me.xp, name, inTop: standings.top.some((r) => r.me) }
      : { rank: null, xp: 0, name, inTop: false },
  };
  return { body, headers: final ? rankingCache.final : rankingCache.open };
}

/** The name on the weekly board: validated here (length, characters, profanity) and in the object. */
app.put('/display-name', async (c) => {
  const user = await requireUser(c, { fresh: true });
  if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
  const parsed = await readJsonLimited<DisplayNameRequest>(c.req.raw, JSON_MAX_BYTES);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid_name', ...(parsed.tooLarge ? {} : { reason: 'empty' }) }, parsed.tooLarge ? 413 : 400, noStore);
  const body = parsed.data;
  if (!body || typeof body !== 'object' || !('name' in body)) return c.json({ error: 'invalid_name', reason: 'empty' }, 400, noStore);
  let name: string | null = null;
  if (body.name !== null) {
    const check = validateDisplayName(body.name);
    if (!check.ok) return c.json({ error: 'invalid_name', reason: check.error }, 400, noStore);
    name = check.name;
  }
  const result = await progressNs(c).getByName(user.id).setDisplayName(user.id, name, Date.now());
  if ('error' in result && result.error === 'moved') return c.json({ error: 'session_moved' }, 401, noStore);
  if ('error' in result) return c.json({ error: result.error }, 429, { ...noStore, 'Retry-After': '3600' });
  return c.json(result, 200, noStore);
});

/**
 * Delete my account (PDPA right to erasure), for guests and Google users alike: the Better Auth
 * user, sessions and sign-in accounts in D1, any other per-user D1 rows, and the progress Durable
 * Object (user-deletion.ts, the same path as the 90-day guest clean-up). Body: DeleteAccountRequest,
 * with the word the learner typed, the account they confirmed and a request ID. Then this
 * browser's session cookies are cleared.
 *
 * A retry with the same request ID after the first request went through (its response was lost)
 * gets that deletion's outcome from its receipt. Another device of the same user is signed out
 * too: its sessions are gone, its writes check the session in D1 (requireSession `fresh`), and the
 * erased object refuses any call (USER_DELETED → 401).
 */
app.post('/account/delete', async (c) => {
  const parsed = await readJsonLimited<Partial<Record<keyof DeleteAccountRequest, unknown>>>(c.req.raw, JSON_MAX_BYTES);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'confirm_required' }, parsed.tooLarge ? 413 : 400, noStore);
  const body = parsed.data;
  const confirm = typeof body?.confirm === 'string' ? body.confirm.normalize('NFC').trim() : '';
  if (confirm !== DELETE_CONFIRM_WORD) return c.json({ error: 'confirm_required' }, 400, noStore);
  const requestId = typeof body?.requestId === 'string' && DELETE_REQUEST_ID_PATTERN.test(body.requestId) ? body.requestId : null;
  const userId = typeof body?.userId === 'string' && body.userId ? body.userId : null;
  if (!requestId || !userId) return c.json({ error: 'invalid_request' }, 400, noStore);

  const user = await requireUser(c, { fresh: true });
  const receipt = await deletionReceipt(c.env.DB, requestId);
  if (receipt) {
    // A retry of a deletion that went through. If the browser has any active session, refuse with
    // 409 so a receipt can never be replayed while signed in.
    if (user) return c.json({ error: 'account_changed' }, 409, noStore);
    await appendClearedCookies(c);
    const response: DeleteAccountResponse = { ok: true, progressErased: receipt.progressErased };
    return c.json(response, 200, noStore);
  }
  if (!user) {
    // No session (expired, or deleted elsewhere): drop the cookies, so this browser starts afresh.
    await appendClearedCookies(c);
    return c.json({ error: 'unauthorized' }, 401, noStore);
  }
  if (user.id !== userId) return c.json({ error: 'account_changed' }, 409, noStore);

  const guest = !!(user as { isAnonymous?: boolean | null }).isAnonymous;
  const { usersDeleted, progressErased } = await deleteAccount(c.env.DB, progressNs(c), user.id, requestId, Date.now(), c.env.SLIP_R2);
  // Counts only: no user ID or email in the logs.
  console.log(JSON.stringify({ event: 'account_deleted', guest, usersDeleted, progressErased }));
  await appendClearedCookies(c);
  const response: DeleteAccountResponse = { ok: true, progressErased };
  return c.json(response, 200, noStore);
});

/**
 * Whether the deletion with this request ID went through: for an app whose delete request got no
 * answer at all, before it makes or adopts another account on that device. The request ID is
 * random and known only to the browser that sent it, so no session is needed (the session is gone
 * if the deletion went through). 404 when there is no such deletion.
 *
 * When it did go through, this answer also expires the browser's session cookies, as the lost
 * answer would have, but only if they hold no live session (checked in D1, in this request): a
 * browser signed in to another account since then keeps that sign-in.
 */
app.get('/account/deletion', async (c) => {
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const { success } = await c.env.ANSWER_CHECK_LIMIT.limit({ key: `deletion:${ip}` });
  if (!success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
  const requestId = c.req.query('requestId') ?? '';
  if (!DELETE_REQUEST_ID_PATTERN.test(requestId)) return c.json({ error: 'invalid_request' }, 400, noStore);
  const receipt = await deletionReceipt(c.env.DB, requestId);
  if (!receipt) return c.json({ error: 'no_such_deletion' }, 404, noStore);
  if (!(await requireUser(c, { fresh: true }))) await appendClearedCookies(c);
  const response: DeleteAccountResponse = { ok: true, progressErased: receipt.progressErased };
  return c.json(response, 200, noStore);
});

/**
 * Expired Better Auth session cookies on the response (sign-out answers with them even when the
 * session rows are gone). Never throws: the caller has already done its work.
 */
async function appendClearedCookies(c: Context<AppEnv>) {
  try {
    const signedOut = await authFor(c).api.signOut({ headers: c.req.raw.headers, returnHeaders: true });
    for (const cookie of signedOut.headers.getSetCookie()) c.header('Set-Cookie', cookie, { append: true });
  } catch (e) {
    console.warn(JSON.stringify({ event: 'clear_cookies_failed', error: String(e) }));
  }
}

/**
 * Download my data (PDPA right of access): everything BeeReady keeps about this learner as one
 * JSON file (DataExport in packages/shared). No tokens, no answer key. Rate-limited per user.
 */
app.get('/account/export', async (c) => {
  // The account the learner is looking at: a file for another account (another tab signed in
  // meanwhile) would be the wrong one to keep before deleting.
  const expected = c.req.query('userId');
  if (!expected) return c.json({ error: 'invalid_request' }, 400, noStore);
  const session = await requireSession(c, { fresh: true });
  if (!session) return c.json({ error: 'unauthorized' }, 401, noStore);
  const { user } = session;
  if (user.id !== expected) return c.json({ error: 'account_changed' }, 409, noStore);
  const { success } = await c.env.EXPORT_LIMIT.limit({ key: user.id });
  if (!success) return c.json({ error: 'too_many_exports' }, 429, { ...noStore, 'Retry-After': '60' });

  const now = Date.now();
  const [account, progress, kru] = await Promise.all([
    exportAccount(c.env.DB, user.id, session.session.id),
    progressNs(c).getByName(user.id).exportForLearner(now),
    progressNs(c).getByName(kruObjectName(user.id)).exportKru(),
  ]);
  if (!account) return c.json({ error: 'unauthorized' }, 401, noStore);
  const body: DataExport = {
    format: DATA_EXPORT_FORMAT,
    version: 1,
    exportedAt: new Date(now).toISOString(),
    about: EXPORT_ABOUT,
    account,
    ...progress,
    kru,
  };
  return c.body(JSON.stringify(body), 200, {
    ...noStore,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="beeready-data-${bangkokDay(now)}.json"`,
    'X-Content-Type-Options': 'nosniff',
  });
});

// A deeper check for an external uptime monitor: the database answers (and so a broken D1 shows as
// a 503). No details in the answer. `/health` stays the cheap one.
app.get('/health/deep', async (c) => {
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const { success } = await c.env.ANSWER_CHECK_LIMIT.limit({ key: `health-deep:${ip}` });
  if (!success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
  try {
    const row = await c.env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    if (row?.ok !== 1) throw new Error('db');
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false }, 503);
  }
});
app.get('/health', (c) => c.json({ ok: true, env: new URL(c.env.BETTER_AUTH_URL).hostname, maintenance: maintenanceOn(c.env.MAINTENANCE) }));

/**
 * The site's front door (L, 2026-12-20: "one link: landing page > log in / sign up > learning").
 * A signed-in member goes straight into the app; everyone else gets the landing page at "/" itself.
 * `?app=gp` still opens the old ก.พ. app's home (its tests and anyone who needs it).
 */
/** Pages outside /api that the Worker answers itself (the front door). */
const site = new Hono<AppEnv>();
site.get('/', async (c) => {
  if (hasSessionCookie(c.req.raw)) {
    const user = await requireUser(c).catch(() => null);
    if (user && !user.isAnonymous) return c.redirect('/kru', 302);
  }
  const origin = new URL(c.env.BETTER_AUTH_URL || SITE_CONFIG.prodOrigin).origin;
  const linkHeader = `<${origin}/llms.txt>; rel="alternate"; type="text/markdown", <${origin}/sitemap.xml>; rel="sitemap"; type="application/xml"`;
  const isHead = c.req.method === 'HEAD';
  const cache = edgeCache();
  const cacheKey = cache ? new Request(`${origin}/__edge/landing-classic`) : null;
  if (cache && cacheKey) {
    const hit = await cache.match(cacheKey);
    if (hit && hit.status === 200) {
      const headers = new Headers(hit.headers);
      headers.set('Cache-Control', 'private, no-cache');
      headers.set('Vary', 'Cookie');
      headers.set('Link', linkHeader);
      return new Response(isHead ? null : hit.body, { status: 200, headers });
    }
  }
  // The approved landing design (L, 2026-12-21): the static page public/landing-classic.html,
  // with its motion, nav and sticker art. The Expo <LandingScreen /> stays at /landing.
  const page = await c.env.ASSETS!.fetch(new Request(new URL('/landing-classic', c.req.url), { method: 'GET' }));
  if (cache && cacheKey && page.status === 200) {
    const toCache = page.clone();
    const cacheHeaders = new Headers(toCache.headers);
    cacheHeaders.set('Cache-Control', 'public, max-age=60');
    waitUntil(
      c,
      cache.put(cacheKey, new Response(toCache.body, { status: 200, headers: cacheHeaders })).catch(() => undefined),
    );
  }
  const headers = new Headers(page.headers);
  headers.set('Cache-Control', 'private, no-cache');
  headers.set('Vary', 'Cookie');
  headers.set('Link', linkHeader);
  return new Response(isHead ? null : page.body, { status: page.status, headers });
});

app.notFound((c) => c.json({ error: 'not_found' }, 404));

const CANONICAL_PROD_HOST = SITE_CONFIG.prodHost;
const CANONICAL_REDIRECT_HOSTS = new Set<string>([SITE_CONFIG.wwwHost]);

/** beeready.ing/ig, /fb and /yt, also as /IG or with a slash at the end. */
const SHORT_LINK = /^\/(ig|fb|yt)\/?$/i;

const LEGACY_KRU_PUBLIC_REDIRECTS: Record<string, string> = {
  '/kru/login': '/login',
  '/kru/register': '/register',
  '/kru/forgot-password': '/forgot-password',
  '/kru/reset-password': '/reset-password',
  '/kru/phone-auth': '/phone-auth',
  '/kru/about': '/about',
  '/kru/faq': '/faq',
  '/kru/contact': '/contact',
};

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    CANONICAL_REDIRECT_HOSTS.has(url.hostname) &&
    new URL(env.BETTER_AUTH_URL).hostname === CANONICAL_PROD_HOST
  ) {
    return new Response(null, {
      status: 301,
      headers: {
        Location: `https://${CANONICAL_PROD_HOST}${url.pathname}${url.search}`,
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }
  if (maintenanceOn(env.MAINTENANCE)) {
    const closed = maintenanceResponse(request);
    if (closed) return closed;
  }
  if (request.method === 'GET' || request.method === 'HEAD') {
    const normPath = url.pathname.replace(/\/+$/, '') || '/';
    const redirectTo = LEGACY_KRU_PUBLIC_REDIRECTS[normPath];
    if (redirectTo) {
      return new Response(null, {
        status: 301,
        headers: {
          Location: `${redirectTo}${url.search}`,
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }
  }
  // Short links for our profiles: the landing page itself, at an address that says where it was opened
  // from (the page reads it, public/landing-classic.html). Its canonical and og:url stay "/".
  if (env.ASSETS && SHORT_LINK.test(url.pathname) && (request.method === 'GET' || request.method === 'HEAD')) {
    return site.fetch(new Request(new URL('/', url), request), env, ctx);
  }
  // "/" is the front door: landing page, or the app for a signed-in member (site.get('/') above).
  if (env.ASSETS && url.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD') && url.searchParams.get('app') !== 'gp') return site.fetch(request, env, ctx);
  // App pages come here only for maintenance mode (runWorkerFirst): hand them to the static assets.
  if (env.ASSETS && url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
    const page = await env.ASSETS.fetch(request);
    // Keep daily ranking and authenticated plans page out of search results.
    const normAssetPath = url.pathname.replace(/\/+$/, '');
    if (normAssetPath === '/free-rank' || normAssetPath === '/kru/plans') {
      const out = new Response(page.body, page);
      out.headers.set('X-Robots-Tag', 'noindex');
      return out;
    }
    return page;
  }
  return app.fetch(request, env, ctx);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return withSecurityHeaders(await route(request, env, ctx), request);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'fetch_error',
          method: request.method,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return withSecurityHeaders(
        new Response(JSON.stringify({ error: 'internal_error' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...noStore },
        }),
        request,
      );
    }
  },
  /**
   * Cron Triggers (cloudflare.config.ts). Every hour ("47 * * * *"): finish deletions whose erase
   * failed (the purge queue). Daily ("17 20 * * *"): a shorter purge-queue pass, which leaves room
   * in the invocation's subrequest budget, then delete guests inactive for 90 days.
   */
  async scheduled(controller, env, ctx) {
    // Every 15 minutes: notifications only (notices.ts).
    if (controller.cron.trim() === NOTICE_CRON) {
      if (maintenanceOn(env.MAINTENANCE)) return;
      const sent = await runNoticeJob(env, progressOf(ctx));
      if (sent.study + sent.dates + sent.trial + sent.nudge > 0) console.log(JSON.stringify({ event: 'notice_job', ...sent }));
      return;
    }
    // The hourly trigger is the one whose hour field is "*".
    const daily = controller.cron.trim().split(/\s+/)[1] !== '*';
    // Objects whose erase failed are not retried again in this invocation.
    const failed = new Set<string>();
    // The purge queue and the daily clean-up are attempted independently; a failure of either still
    // fails the invocation (after the other has run), so it shows in the Cron Trigger's history.
    let purgeError: unknown = null;
    try {
      const purged = await finishPurges(env.DB, progressOf(ctx), {
        failed,
        maxBatches: daily ? 1 : 3,
        includeOrphanScan: daily,
        slipR2: env.SLIP_R2,
      });
      // Counts only: no user IDs or emails in the logs.
      if (purged.erased + purged.eraseFailed + purged.skipped > 0) console.log(JSON.stringify({ event: 'purge_queue', ...purged }));
    } catch (e) {
      purgeError = e;
      console.error(JSON.stringify({ event: 'purge_queue_failed', error: String(e) }));
    }
    if (daily) {
      if (maintenanceOn(env.MAINTENANCE)) {
        // Learners cannot sign in during maintenance, so a guest near the 90-day mark could not
        // renew: the clean-up waits until maintenance is over.
        console.log(JSON.stringify({ event: 'guest_cleanup', skipped: 'maintenance' }));
      } else {
        try {
          const result = await cleanupGuests(env.DB, progressOf(ctx), { dryRun: isDryRun(env.GUEST_CLEANUP_DRY_RUN), failed });
          console.log(JSON.stringify({ event: 'guest_cleanup', inactiveDays: GUEST_INACTIVE_DAYS, ...result }));
        } catch (e) {
          purgeError = purgeError ?? e;
          console.error(JSON.stringify({ event: 'guest_cleanup_failed', error: String(e) }));
        }
        // Email sign-ups never verified (they can't sign in, so hold no data): free the address.
        // Only accounts made after verification went live (EMAIL_VERIFY_SINCE): earlier ones signed in at once.
        const verifySince = Number(env.EMAIL_VERIFY_SINCE);
        if (emailVerificationOn(env) && verifySince > 0 && !isDryRun(env.GUEST_CLEANUP_DRY_RUN)) {
          // A failure still fails the invocation (so it shows in the Cron history), as the purge's does.
          const unverified = await cleanupUnverified(env.DB, { since: verifySince }).catch((e: unknown) => {
            purgeError = purgeError ?? e;
            console.error(JSON.stringify({ event: 'unverified_cleanup_failed', error: String(e) }));
            return 0;
          });
          if (unverified) console.log(JSON.stringify({ event: 'unverified_cleanup', deleted: unverified, days: UNVERIFIED_DAYS }));
        }
      }
      // Prune stale D1 rows independently and bounded regardless of maintenance mode.
      const now = Date.now();
      const pruneTasks: { key: string; sql: string; bind: (string | number)[] }[] = [
        { key: 'reports', sql: `DELETE FROM question_report WHERE rowid IN (SELECT rowid FROM question_report WHERE created_at < ? LIMIT 5000)`, bind: [now - QUESTION_REPORT_DAYS * DAY_MS] },
        { key: 'verifications', sql: `DELETE FROM verification WHERE rowid IN (SELECT rowid FROM verification WHERE expires_at < ? LIMIT 5000)`, bind: [now] },
        { key: 'bindings', sql: `DELETE FROM email_verify_binding WHERE rowid IN (SELECT rowid FROM email_verify_binding WHERE expires_at < ? LIMIT 5000)`, bind: [now] },
        { key: 'evictions', sql: `DELETE FROM session_eviction WHERE rowid IN (SELECT rowid FROM session_eviction WHERE evicted_at < ? LIMIT 5000)`, bind: [now - DAY_MS] },
        { key: 'sessions', sql: `DELETE FROM session WHERE rowid IN (SELECT rowid FROM session WHERE expires_at < ? LIMIT 5000)`, bind: [now] },
        { key: 'notices', sql: `DELETE FROM notice WHERE rowid IN (SELECT rowid FROM notice WHERE created_at < ? LIMIT 5000)`, bind: [now - 180 * DAY_MS] },
        { key: 'deviceLogs', sql: `DELETE FROM device_log WHERE rowid IN (SELECT rowid FROM device_log WHERE ended_at IS NOT NULL AND ended_at < ? LIMIT 5000)`, bind: [now - 180 * DAY_MS] },
        { key: 'openPromptpayOrders', sql: `DELETE FROM pp_order WHERE rowid IN (SELECT rowid FROM pp_order WHERE status = 'open' AND created_at < ? LIMIT 5000)`, bind: [now - 7 * DAY_MS] },
        { key: 'funnelCounts', sql: `DELETE FROM funnel_count WHERE rowid IN (SELECT rowid FROM funnel_count WHERE day < ? LIMIT 5000)`, bind: [bangkokDay(now - 180 * DAY_MS)] },
      ];
      const pruned: Record<string, number> = {};
      let totalPruned = 0;
      for (const task of pruneTasks) {
        try {
          const res = await env.DB.prepare(task.sql).bind(...task.bind).run();
          const n = res.meta.changes ?? 0;
          pruned[task.key] = n;
          totalPruned += n;
        } catch (e) {
          purgeError = purgeError ?? e;
          console.error(JSON.stringify({ event: 'd1_prune_failed', table: task.key, error: String(e) }));
        }
      }
      if (totalPruned > 0) console.log(JSON.stringify({ event: 'd1_prune', ...pruned }));
      try {
        // Free-round rows (nickname, answers) go after FREE_PLAY_DAYS, as the privacy page says.
        const freePlays = await pruneFreePlays(env.DB, now);
        if (freePlays > 0) console.log(JSON.stringify({ event: 'free_play_prune', deleted: freePlays }));
      } catch (e) {
        purgeError = purgeError ?? e;
        console.error(JSON.stringify({ event: 'free_play_prune_failed', error: String(e) }));
      }
    }
    if (purgeError) throw purgeError;
  },
  async queue(batch, env, ctx) {
    await handleNoticeQueue(batch as MessageBatch<NoticeQueueMessage>, env, progressOf(ctx));
  },
} satisfies ExportedHandler<Env>;

// ---- account data export ----------------------------------------------------------------------------

const EXPORT_ABOUT =
  'ไฟล์นี้คือข้อมูลทั้งหมดที่ BeeReady เก็บเกี่ยวกับคุณ ณ เวลาที่ดาวน์โหลด ได้แก่ บัญชีและอุปกรณ์ที่เข้าสู่ระบบ การตั้งค่าการสอบ สถิติ ' +
  'ประวัติการฝึกและการสอบเสมือนจริง (ข้อที่คุณเลือก ผลรายข้อว่าถูกหรือผิดของการสอบเสมือนจริงและแบบวัดระดับ ' +
  'และคะแนนรวมของบทเรียนและแบบฝึก) รายงานปัญหาข้อสอบที่คุณส่ง รหัสข้อที่คุณเคยเห็นเฉลยแล้ว ' +
  '(ผู้ช่วย AI อธิบายได้เฉพาะข้อเหล่านี้) และชื่อกับ XP ของคุณในตารางอันดับรายสัปดาห์ ' +
  'ประวัติการใช้อุปกรณ์ การแจ้งเตือน การตั้งค่าการแจ้งเตือน วันที่ทีมงานเพิ่มให้ แผนที่เลือกตอนสมัคร ที่มาของการสมัคร ชื่อผู้ใช้ และอีเมลที่กรอกตอนชำระเงิน ' +
  'ไม่มีเฉลยหรือคำอธิบายข้อสอบ ' +
  'และไม่มีรหัสเข้าสู่ระบบใด ๆ เวลาทั้งหมดเป็นเวลาสากล (UTC)';

type ExtendedExportedAccount = ExportedAccount & {
  deviceLogs: { device: string; city: string | null; createdAt: string; endedAt: string | null; endedBy: string | null }[];
  notices: { id: string; kind: string; title: string; body: string; go: string | null; href: string | null; createdAt: string; readAt: string | null }[];
  noticePrefs: { prefs: unknown; studyOn: boolean; studyMin: number; quietOn: boolean; quietFromMin: number; quietToMin: number; updatedAt: string } | null;
  dayGrants: { id: string; days: number; message: string | null; createdAt: string; until: string; seenAt: string | null }[];
  signupPlan: { plan: string; createdAt: string; freeAt: string | null } | null;
  signupSource: { ref: string | null; utmSource: string | null; utmMedium: string | null; utmCampaign: string | null; createdAt: string } | null;
  username: string | null;
  /** Typed at checkout for the receipt and refunds. */
  paymentEmail: string | null;
};

/** The D1 part of the export: user, sign-in methods, sessions and learner records, never a token or secret. */
async function exportAccount(db: D1Database, userId: string, currentSessionId: string): Promise<ExtendedExportedAccount | null> {
  const [users, accounts, sessions, passRows, promoRows, ppRows, deviceRows, noticeRows, noticePrefRows, grantRows, signupPlanRows, signupSourceRows, usernameRows, payEmailRows] = await db.batch([
    db.prepare(`SELECT id, name, email, image, created_at, updated_at, is_anonymous FROM user WHERE id = ?`).bind(userId),
    db.prepare(`SELECT provider_id, account_id, created_at FROM account WHERE user_id = ? ORDER BY created_at`).bind(userId),
    db
      .prepare(`SELECT id, created_at, updated_at, expires_at, ip_address, user_agent FROM session WHERE user_id = ? ORDER BY created_at`)
      .bind(userId),
    db.prepare(`SELECT plan, amount_thb, created_at, expires_at FROM pass WHERE user_id = ? ORDER BY created_at`).bind(userId),
    db.prepare(`SELECT kind, ref, claimed_at, expires_at FROM promo_claim WHERE user_id = ?`).bind(userId),
    db.prepare(`SELECT plan, amount_thb, status, created_at, paid_at FROM pp_order WHERE user_id = ? ORDER BY created_at`).bind(userId),
    db.prepare(`SELECT device, city, created_at, ended_at, ended_by FROM device_log WHERE user_id = ? ORDER BY created_at`).bind(userId),
    db.prepare(`SELECT id, kind, title, body, go, href, created_at, read_at FROM notice WHERE user_id = ? ORDER BY created_at`).bind(userId),
    db
      .prepare(`SELECT prefs, study_on, study_min, quiet_on, quiet_from_min, quiet_to_min, updated_at FROM notice_pref WHERE user_id = ?`)
      .bind(userId),
    // Exclude team-only `reason` and `author`.
    db.prepare(`SELECT id, days, message, created_at, until, seen_at FROM day_grant WHERE user_id = ? ORDER BY created_at`).bind(userId),
    db.prepare(`SELECT plan, created_at, free_at FROM signup_plan WHERE user_id = ?`).bind(userId),
    db.prepare(`SELECT ref, utm_source, utm_medium, utm_campaign, created_at FROM signup_source WHERE user_id = ?`).bind(userId),
    db.prepare(`SELECT handle FROM kru_username WHERE user_id = ?`).bind(userId),
    db.prepare(`SELECT email FROM pay_email WHERE user_id = ?`).bind(userId),
  ]);
  const pr = (promoRows!.results as { kind: string; ref: string | null; claimed_at: number; expires_at: number }[])[0];
  type PassRow = { plan: string; amount_thb: number; created_at: number; expires_at: number };
  type UserRow = { id: string; name: string; email: string; image: string | null; created_at: number; updated_at: number; is_anonymous: number | null };
  type DeviceRow = { device: string; city: string | null; created_at: number; ended_at: number | null; ended_by: string | null };
  type NoticeRow = { id: string; kind: string; title: string; body: string; go: string | null; href: string | null; created_at: number; read_at: number | null };
  type NoticePrefRow = { prefs: string; study_on: number; study_min: number; quiet_on: number; quiet_from_min: number; quiet_to_min: number; updated_at: number };
  type DayGrantRow = { id: string; days: number; message: string | null; created_at: number; until: number; seen_at: number | null };
  type SignupPlanRow = { plan: string; created_at: number; free_at: number | null };
  type SignupSourceRow = { ref: string | null; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null; created_at: number };
  const u = (users!.results as UserRow[])[0];
  if (!u) return null;
  const iso = (ms: number) => new Date(ms).toISOString();
  const np = (noticePrefRows!.results as NoticePrefRow[])[0];
  let parsedPrefs: unknown = null;
  if (np) {
    try {
      parsedPrefs = JSON.parse(np.prefs);
    } catch {
      parsedPrefs = null;
    }
  }
  const sp = (signupPlanRows!.results as SignupPlanRow[])[0];
  const ss = (signupSourceRows!.results as SignupSourceRow[])[0];
  return {
    id: u.id,
    name: u.name,
    email: PLACEHOLDER_EMAIL.test(u.email) ? null : u.email,
    isGuest: !!u.is_anonymous,
    image: u.image,
    createdAt: iso(u.created_at),
    updatedAt: iso(u.updated_at),
    passes: (passRows!.results as PassRow[]).map((p) => ({ plan: p.plan, amountThb: p.amount_thb, purchasedAt: iso(p.created_at), expiresAt: iso(p.expires_at) })),
    promptpayOrders: (ppRows!.results as { plan: string; amount_thb: number; status: string; created_at: number; paid_at: number | null }[]).map((o) => ({
      plan: o.plan,
      amountThb: o.amount_thb,
      status: o.status,
      createdAt: iso(o.created_at),
      paidAt: o.paid_at ? iso(o.paid_at) : null,
    })),
    promo: pr ? { kind: pr.kind, ref: pr.ref, claimedAt: new Date(pr.claimed_at).toISOString(), expiresAt: new Date(pr.expires_at).toISOString() } : null,
    signInMethods: (accounts!.results as { provider_id: string; account_id: string; created_at: number }[]).map((a) => ({
      provider: a.provider_id,
      accountId: a.account_id,
      createdAt: iso(a.created_at),
    })),
    sessions: (
      sessions!.results as { id: string; created_at: number; updated_at: number; expires_at: number; ip_address: string | null; user_agent: string | null }[]
    ).map((s) => ({
      createdAt: iso(s.created_at),
      updatedAt: iso(s.updated_at),
      expiresAt: iso(s.expires_at),
      ipAddress: s.ip_address,
      userAgent: s.user_agent,
      current: s.id === currentSessionId,
    })),
    deviceLogs: (deviceRows!.results as DeviceRow[]).map((d) => ({
      device: d.device,
      city: d.city,
      createdAt: iso(d.created_at),
      endedAt: d.ended_at !== null ? iso(d.ended_at) : null,
      endedBy: d.ended_by,
    })),
    notices: (noticeRows!.results as NoticeRow[]).map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body,
      go: n.go,
      href: n.href,
      createdAt: iso(n.created_at),
      readAt: n.read_at !== null ? iso(n.read_at) : null,
    })),
    noticePrefs: np
      ? {
          prefs: parsedPrefs,
          studyOn: np.study_on === 1,
          studyMin: np.study_min,
          quietOn: np.quiet_on === 1,
          quietFromMin: np.quiet_from_min,
          quietToMin: np.quiet_to_min,
          updatedAt: iso(np.updated_at),
        }
      : null,
    dayGrants: (grantRows!.results as DayGrantRow[]).map((g) => ({
      id: g.id,
      days: g.days,
      message: g.message,
      createdAt: iso(g.created_at),
      until: iso(g.until),
      seenAt: g.seen_at !== null ? iso(g.seen_at) : null,
    })),
    signupPlan: sp ? { plan: sp.plan, createdAt: iso(sp.created_at), freeAt: sp.free_at !== null ? iso(sp.free_at) : null } : null,
    signupSource: ss
      ? {
          ref: ss.ref,
          utmSource: ss.utm_source,
          utmMedium: ss.utm_medium,
          utmCampaign: ss.utm_campaign,
          createdAt: iso(ss.created_at),
        }
      : null,
    username: (usernameRows!.results as { handle: string }[])[0]?.handle ?? null,
    paymentEmail: (payEmailRows!.results as { email: string }[])[0]?.email ?? null,
  };
}

// ---- validation and scoring -----------------------------------------------------------------------

function parseProfile(body: unknown): Profile | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.examId !== 'string' || !getExam(b.examId)) return null;
  if (b.examDate !== null && !isDayKey(b.examDate)) return null;
  if (b.startMode !== 'scratch' && b.startMode !== 'placement') return null;
  if (!(DAILY_GOALS as readonly unknown[]).includes(b.dailyGoal)) return null;
  // `unlocked` and `placementPct` from the client are ignored: the Durable Object keeps its own,
  // derived from placement attempts it scored.
  return {
    examId: b.examId,
    examDate: b.examDate as string | null,
    startMode: b.startMode,
    dailyGoal: b.dailyGoal as Profile['dailyGoal'],
    unlocked: {},
    placementPct: null,
    updatedAt: Date.now(),
  };
}

export function scoreRequest(body: AttemptRequest | null, now: number): { attempt: ScoredAttempt } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'invalid_body' };
  if (typeof body.id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.id)) return { error: 'invalid_id' };
  if (!ATTEMPT_KINDS.includes(body.kind)) return { error: 'invalid_kind' };
  const exam = typeof body.examId === 'string' ? getExam(body.examId) : undefined;
  if (!exam) return { error: 'invalid_exam' };
  if (typeof body.setId !== 'string') return { error: 'invalid_set' };
  const allowed = allowedQuestionIds(exam, body.kind, body.setId);
  if (!allowed) return { error: 'invalid_set' };
  if (!Array.isArray(body.answers)) return { error: 'invalid_answers' };
  for (const a of body.answers) {
    if (!a || typeof a !== 'object' || typeof a.questionId !== 'string') return { error: 'invalid_answers' };
  }
  // Lessons, placement and mocks must answer exactly their set (unanswered = choice null), so a
  // partial set cannot score as a perfect one. Drills pick a few questions from the pool.
  const problem = checkAnswerSet(body.answers, allowed, body.kind === 'drill' ? 'subset' : 'exact', MAX_DRILL_ANSWERS);
  if (problem === 'unexpected') return { error: 'question_not_in_set' };
  if (problem) return { error: `answers_${problem}` };
  let score;
  try {
    score = scoreAnswers(
      // allowedQuestionIds() only returns IDs from the bundled packs, so the key has them all.
      new Map([...allowed].map((id) => [id, answerKeyFor(id)!])),
      body.answers,
    );
  } catch (e) {
    if (e instanceof UnknownQuestionError) return { error: 'invalid_choice' };
    throw e;
  }
  // Clamp client clocks: a set finished up to 7 days ago (sent late from an offline queue) still
  // counts for the day it was finished; anything in the future counts as now.
  const finishedAt = Number.isFinite(body.finishedAt) ? Math.min(Math.max(body.finishedAt, now - 7 * 86_400_000), now) : now;
  // A set takes minutes; a day covers any real one and keeps the stored time a valid date.
  const startedAt = Number.isFinite(body.startedAt) ? Math.min(Math.max(body.startedAt, finishedAt - 86_400_000), finishedAt) : finishedAt;
  const limit = body.kind === 'mock' ? (mockTimeLimitSec(exam, body.setId) ?? 3600) + 60 : 2 * 3600;
  const durationSec = Math.max(0, Math.min(limit, Math.round((finishedAt - startedAt) / 1000)));
  return {
    attempt: {
      id: body.id,
      kind: body.kind,
      examId: exam.id,
      setId: body.setId,
      startedAt,
      finishedAt,
      day: bangkokDay(finishedAt),
      durationSec,
      total: score.total,
      correct: score.correct,
      pct: score.pct,
      xp: xpFor(body.kind, score),
      bySubject: score.bySubject,
      byTopic: score.byTopic,
      answers: score.answers,
    },
  };
}

function answerKeyFor(id: string) {
  return answerKey.get(id);
}

function reviewOf(attempt: ScoredAttempt): ReviewItem[] {
  // Every ID was scored from the bundled packs, so each has a reveal.
  return attempt.answers.map((a) => ({ ...a, ...revealOf(a.questionId)! }));
}

function reviewOfStoredAnswers(answers: StoredAnswer[]): ReviewItem[] {
  return answers
    .map((a) => {
      const key = answerKey.get(a.questionId);
      const reveal = revealOf(a.questionId);
      if (!key || !reveal) return null;
      return {
        ...a,
        subjectId: key.subjectId,
        topicId: key.topicId,
        ...reveal,
      };
    })
    .filter((item): item is ReviewItem => item !== null);
}
