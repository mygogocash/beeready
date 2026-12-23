import { SITE_CONFIG } from '@beeready/shared';

/**
 * LIFF IDs are public identifiers (they appear in https://liff.line.me/<id> links), so they live in
 * code. Each deployed environment has its own LIFF app because the endpoint URL differs.
 * Precedence: EXPO_PUBLIC_LIFF_ID (build-time) -> window.__BEE_CONFIG__.liffId (runtime) -> host map.
 */
const LIFF_ID_BY_HOST: Record<string, string> = {
  'beeready-dev.myinternal.workers.dev': '2013293537-UlFHmsCn',
  'beeready-staging.myinternal.workers.dev': '2013293538-xNLJMJZF',
  [SITE_CONFIG.prodHost]: '2013293539-SBdHVPy1',
};

/**
 * Cloudflare Web Analytics site tokens, per host (public: they appear in every page). The beacon is
 * cookieless, so it runs without consent; it is added only on a host listed here with a token, so
 * local runs, CI and any host without a token send nothing. +html.tsx puts it in the static HTML,
 * which is the same build for dev and staging, hence the lookup by host.
 * PostHog is configured per mode in apps/worker/cloudflare.config.ts instead (via /api/features).
 */
export const WEB_ANALYTICS_TOKEN_BY_HOST: Record<string, string> = {
  // Filled in once the owner adds each host as a site in Cloudflare → Web Analytics (manual JS snippet).
  'beeready-dev.myinternal.workers.dev': '',
  'beeready-staging.myinternal.workers.dev': '',
};

export function getLiffId(): string | undefined {
  const fromEnv = process.env.EXPO_PUBLIC_LIFF_ID?.trim();
  if (fromEnv) return fromEnv;
  if (typeof window === 'undefined') return undefined;
  const fromRuntime = (window as { __BEE_CONFIG__?: { liffId?: string } }).__BEE_CONFIG__?.liffId?.trim();
  if (fromRuntime) return fromRuntime;
  const host = window.location?.hostname;
  return host ? LIFF_ID_BY_HOST[host] : undefined;
}

/** Base URL of the Worker API. Same origin on web; native builds need an absolute URL. */
export function getApiOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) return window.location.origin;
  return process.env.EXPO_PUBLIC_API_ORIGIN ?? 'http://localhost:8787';
}

/**
 * Native fetch sends no Origin header, and Better Auth refuses a cookie-bearing POST without one
 * (sign-out, sign-in, password reset...). This marker lets the Worker vouch for the request: a
 * browser page of another site cannot add a custom header without a CORS preflight, which the
 * Worker never grants, so the browser CSRF check stays as strict as before.
 */
export function nativeClientHeaders(): Record<string, string> {
  // React Native sets navigator.product; no import of react-native, so node-run tests can load this file.
  const native = typeof navigator !== 'undefined' && (navigator as { product?: string }).product === 'ReactNative';
  return native ? { 'X-BR-Native': '1' } : {};
}
