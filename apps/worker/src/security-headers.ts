/**
 * Browser security headers on every response the Worker answers: the API, the app's pages (which
 * pass through the Worker, see runWorkerFirst in cloudflare.config.ts) and the maintenance page.
 * Static files that skip the Worker (scripts, fonts, packs, icons) do not get them; they are not
 * documents, so the headers would do little there.
 *
 * No script-src Content-Security-Policy yet: the Expo web export and the analytics planned in
 * PR #8 load scripts that a strict policy would block, so a full policy needs testing against the
 * built app first. `frame-ancestors 'none'` is the one CSP directive set now (clickjacking).
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  // HTTPS only, for a year. No includeSubDomains or preload: workers.dev is not ours to pin.
  'Strict-Transport-Security': 'max-age=31536000',
  // Never sniff a JSON or text response into HTML or a script.
  'X-Content-Type-Options': 'nosniff',
  // No other site may frame the app (clickjacking on the sign-in, delete-account and answer pages).
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  // Send only the origin to other sites, never a path or query (lesson and attempt IDs).
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // The app uses none of these; a script injected through a dependency cannot either.
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Permitted-Cross-Domain-Policies': 'none',
};

export const API_JSON_CSP = "default-src 'none'; frame-ancestors 'none'";

/**
 * The response with the security headers added. Headers the handler already set win, so a route
 * can still choose its own. Responses with immutable headers (e.g. straight from fetch or the
 * static assets) are copied first.
 */
export function withSecurityHeaders(res: Response, req?: Request): Response {
  // A WebSocket upgrade (status 101) cannot be rebuilt; none exist today, but leave one alone.
  if (res.status === 101) return res;
  const isApiJson = (() => {
    if (!req) return false;
    const { pathname } = new URL(req.url);
    return (pathname === '/api' || pathname.startsWith('/api/')) && (res.headers.get('content-type') ?? '').toLowerCase().includes('application/json');
  })();
  const apply = (headers: Headers) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (headers.has(name)) continue;
      headers.set(name, name === 'Content-Security-Policy' && isApiJson ? API_JSON_CSP : value);
    }
  };
  let out = res;
  try {
    apply(out.headers);
  } catch {
    out = new Response(res.body, res);
    apply(out.headers);
  }
  return out;
}
