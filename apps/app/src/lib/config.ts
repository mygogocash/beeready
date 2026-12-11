/**
 * LIFF IDs are public identifiers (they appear in https://liff.line.me/<id> links), so they live in
 * code. Each deployed environment has its own LIFF app because the endpoint URL differs.
 * EXPO_PUBLIC_LIFF_ID (inlined at build time) overrides the host lookup, e.g. for local testing.
 */
const LIFF_ID_BY_HOST: Record<string, string> = {
  // Filled in after the owner creates the LIFF apps in the LINE Developers Console.
  // 'beeready-dev.<subdomain>.workers.dev': '2000000000-xxxxxxxx',
  // 'beeready-staging.<subdomain>.workers.dev': '2000000000-yyyyyyyy',
};

export function getLiffId(): string | undefined {
  const fromEnv = process.env.EXPO_PUBLIC_LIFF_ID;
  if (fromEnv) return fromEnv;
  if (typeof window === 'undefined') return undefined;
  return LIFF_ID_BY_HOST[window.location.hostname];
}

/** Base URL of the Worker API. Same origin on web; native builds need an absolute URL. */
export function getApiOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) return window.location.origin;
  return process.env.EXPO_PUBLIC_API_ORIGIN ?? 'http://localhost:8787';
}
