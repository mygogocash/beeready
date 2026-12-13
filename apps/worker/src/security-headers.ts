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
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'X-Permitted-Cross-Domain-Policies': 'none',
};

/**
 * The response with the security headers added. Headers the handler already set win, so a route
 * can still choose its own. Responses with immutable headers (e.g. straight from fetch or the
 * static assets) are copied first.
 */
export function withSecurityHeaders(res: Response): Response {
  // A WebSocket upgrade (status 101) cannot be rebuilt; none exist today, but leave one alone.
  if (res.status === 101) return res;
  let out = res;
  try {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) if (!out.headers.has(name)) out.headers.set(name, value);
  } catch {
    out = new Response(res.body, res);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) if (!out.headers.has(name)) out.headers.set(name, value);
  }
  return out;
}
