/**
 * Browser security headers on every response the Worker answers: the API, the app's pages (which
 * pass through the Worker, see runWorkerFirst in cloudflare.config.ts) and the maintenance page.
 * Static files that skip the Worker (scripts, fonts, packs, icons) do not get them; they are not
 * documents, so the headers would do little there.
 *
 * Enforced HTML CSP stays intentionally narrow (`frame-ancestors 'none'; object-src 'none';
 * base-uri 'self'`) while `HTML_CSP_REPORT_ONLY` stages the full production policy in report-only
 * mode against the built app (Stripe, Cloudflare Insights, Firebase/reCAPTCHA, LINE LIFF, Google,
 * Apple, PostHog — zero Google Fonts). Once violation reports are clean, `'unsafe-inline'` in
 * `script-src` can be replaced with nonces/hashes and promoted to `Content-Security-Policy`.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  // HTTPS only, for a year. No includeSubDomains or preload: workers.dev is not ours to pin.
  'Strict-Transport-Security': 'max-age=31536000',
  // Never sniff a JSON or text response into HTML or a script.
  'X-Content-Type-Options': 'nosniff',
  // No other site may frame the app (clickjacking on the sign-in, delete-account and answer pages).
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  // Send only the origin to other sites, never a path or query (lesson and attempt IDs).
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // The app uses none of these; a script injected through a dependency cannot either.
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Permitted-Cross-Domain-Policies': 'none',
};

export const API_JSON_CSP = "default-src 'none'; frame-ancestors 'none'";

/**
 * Staged full CSP for HTML documents (report-only until promoted). Self-hosted fonts only.
 * Note: `frame-ancestors` is already enforced in `SECURITY_HEADERS['Content-Security-Policy']`,
 * and `upgrade-insecure-requests` is ignored in report-only headers (browsers emit a console error);
 * add `upgrade-insecure-requests` back when promoting this policy to enforced `Content-Security-Policy`.
 */
export const HTML_CSP_REPORT_ONLY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self' https://accounts.google.com https://access.line.me https://appleid.apple.com https://checkout.stripe.com",
  "script-src 'self' 'unsafe-inline' https://js.stripe.com https://static.cloudflareinsights.com https://static.line-scdn.net https://www.google.com https://www.gstatic.com https://apis.google.com https://us-assets.i.posthog.com https://eu-assets.i.posthog.com",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https://profile.line-scdn.net https://obs.line-scdn.net https://lh3.googleusercontent.com https://q.stripe.com",
  "connect-src 'self' https://api.stripe.com https://r.stripe.com https://m.stripe.network https://cloudflareinsights.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://www.google.com https://api.line.me https://access.line.me https://liffsdk.line-scdn.net https://us.i.posthog.com https://eu.i.posthog.com https://us-assets.i.posthog.com https://eu-assets.i.posthog.com",
  "frame-src 'self' https://js.stripe.com https://hooks.stripe.com https://checkout.stripe.com https://www.google.com https://recaptcha.google.com https://*.firebaseapp.com https://access.line.me https://liff.line.me https://appleid.apple.com",
  "worker-src 'self' blob:",
].join('; ');

/**
 * The response with the security headers added. Headers the handler already set win, so a route
 * can still choose its own. Responses with immutable headers (e.g. straight from fetch or the
 * static assets) are copied first.
 */
export function withSecurityHeaders(res: Response, req?: Request): Response {
  // A WebSocket upgrade (status 101) cannot be rebuilt; none exist today, but leave one alone.
  if (res.status === 101) return res;
  let isApi = false;
  if (req) {
    const { pathname } = new URL(req.url);
    isApi = pathname === '/api' || pathname.startsWith('/api/');
  }
  const out = new Response(res.body, res);
  const hadHandlerCsp = out.headers.has('Content-Security-Policy');
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (out.headers.has(name)) continue;
    out.headers.set(name, name === 'Content-Security-Policy' && isApi ? API_JSON_CSP : value);
  }
  const contentType = (out.headers.get('Content-Type') ?? '').toLowerCase();
  if (!isApi && !hadHandlerCsp && contentType.includes('text/html') && !out.headers.has('Content-Security-Policy-Report-Only')) {
    out.headers.set('Content-Security-Policy-Report-Only', HTML_CSP_REPORT_ONLY);
  }
  return out;
}
