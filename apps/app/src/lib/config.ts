/**
 * LIFF IDs are public identifiers (they appear in https://liff.line.me/<id> links), so they live in
 * code. Each deployed environment has its own LIFF app because the endpoint URL differs.
 * Precedence: EXPO_PUBLIC_LIFF_ID (build-time) -> window.__BEE_CONFIG__.liffId (runtime) -> host map.
 */
const LIFF_ID_BY_HOST: Record<string, string> = {
  // Filled in after the owner creates the LIFF apps in the LINE Developers Console (no fabricated IDs).
  // dev:     'beeready-dev.myinternal.workers.dev': '<dev LIFF ID>',
  // dev:     'dev.beeready.formulal.cc': '<dev LIFF ID>',
  // staging: 'beeready-staging.myinternal.workers.dev': '<staging LIFF ID>',
  // staging: 'staging.beeready.formulal.cc': '<staging LIFF ID>',
  // prod:    'beeready.formulal.cc': '<prod LIFF ID>',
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
  return LIFF_ID_BY_HOST[window.location.hostname];
}

/** Base URL of the Worker API. Same origin on web; native builds need an absolute URL. */
export function getApiOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) return window.location.origin;
  return process.env.EXPO_PUBLIC_API_ORIGIN ?? 'http://localhost:8787';
}
