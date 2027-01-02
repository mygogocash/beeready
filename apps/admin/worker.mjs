// Worker entry (wrangler.jsonc "main"). It wraps the Worker that `opennextjs-cloudflare build`
// generates so that the Cloudflare Access check runs before anything is served, static files
// included: "assets.run_worker_first" sends every request here, and only a request with a valid
// Access token (src/lib/access-gate.ts) reaches the files in ASSETS or the Next server.
import openNext from './.open-next/worker.js'
import { ACCESS_VERIFIED_HEADER, checkAccess, stampAccessVerified } from './src/lib/access-gate.ts'

export * from './.open-next/worker.js'

const SANDBOX_PREFIXES = ['/api/media/file/', '/api/pass-slip/', '/api/promptpay-slip/', '/api/slip-file/']
const HTML_BASELINE_CSP = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'"

function normalizePathname(pathname) {
  let decoded = pathname
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    // Keep raw pathname when percent-encoding is malformed; still collapse slashes.
  }
  return decoded.replace(/\/+/g, '/').toLowerCase()
}

function isStaticAssetPath(pathname) {
  const norm = normalizePathname(pathname)
  if (norm.startsWith('/api/')) return false
  if (norm.startsWith('/_next/static/') || norm.startsWith('/avatars/') || norm.startsWith('/brand/')) return true
  const lastSegment = norm.slice(norm.lastIndexOf('/') + 1)
  return !lastSegment.startsWith('.') && /\.[a-z0-9]{1,12}$/.test(lastSegment)
}

function withSecurityHeaders(response, pathname) {
  const headers = new Headers(response.headers)
  const norm = normalizePathname(pathname)
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('X-Frame-Options', 'DENY')
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  headers.set('Cross-Origin-Opener-Policy', 'same-origin')
  headers.set('Cross-Origin-Resource-Policy', 'same-origin')
  if (SANDBOX_PREFIXES.some((prefix) => norm.startsWith(prefix))) {
    headers.set('Content-Security-Policy', "sandbox; default-src 'none'")
  } else {
    const contentType = headers.get('content-type')?.toLowerCase() ?? ''
    if (contentType.includes('text/html') && !headers.has('content-security-policy')) {
      headers.set('Content-Security-Policy', HTML_BASELINE_CSP)
    }
  }
  if (norm.startsWith('/api/media/file/')) {
    headers.set('Cache-Control', 'private, no-store')
  } else if (norm.startsWith('/_next/static/') && response.ok) {
    headers.set('Cache-Control', 'private, max-age=31536000, immutable')
  } else if ((norm.startsWith('/avatars/') || norm.startsWith('/brand/')) && response.ok) {
    headers.set('Cache-Control', 'private, max-age=86400')
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const cleanHeaders = new Headers(request.headers)
    cleanHeaders.delete(ACCESS_VERIFIED_HEADER)
    const { refusal, verified } = await checkAccess(url, cleanHeaders, env)
    if (refusal) return withSecurityHeaders(refusal, url.pathname)
    if ((request.method === 'GET' || request.method === 'HEAD') && isStaticAssetPath(url.pathname)) {
      const assetReq = request.headers.has(ACCESS_VERIFIED_HEADER) ? new Request(request, { headers: cleanHeaders }) : request
      const file = await env.ASSETS.fetch(assetReq)
      if (file.status !== 404) return withSecurityHeaders(file, url.pathname)
    }
    if (verified) stampAccessVerified(cleanHeaders)
    const forwarded = new Request(request, { headers: cleanHeaders })
    return withSecurityHeaders(await openNext.fetch(forwarded, env, ctx), url.pathname)
  },
}
