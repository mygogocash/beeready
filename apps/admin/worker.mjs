// Worker entry (wrangler.jsonc "main"). It wraps the Worker that `opennextjs-cloudflare build`
// generates so that the Cloudflare Access check runs before anything is served, static files
// included: "assets.run_worker_first" sends every request here, and only a request with a valid
// Access token (src/lib/access-gate.ts) reaches the files in ASSETS or the Next server.
import openNext from './.open-next/worker.js'
import { ACCESS_VERIFIED_HEADER, accessRefusal, stampAccessVerified } from './src/lib/access-gate.ts'

export * from './.open-next/worker.js'

const SANDBOX_PREFIXES = ['/api/media/file/', '/api/pass-slip/', '/api/promptpay-slip/', '/api/slip-file/']

function isStaticAssetPath(pathname) {
  if (pathname.startsWith('/api/')) return false
  if (pathname.startsWith('/_next/static/') || pathname.startsWith('/avatars/')) return true
  const lastSegment = pathname.slice(pathname.lastIndexOf('/') + 1)
  return !lastSegment.startsWith('.') && /\.[a-zA-Z0-9]{1,12}$/.test(lastSegment)
}

function withSecurityHeaders(response, pathname) {
  const headers = new Headers(response.headers)
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('X-Frame-Options', 'DENY')
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  headers.set('Strict-Transport-Security', 'max-age=31536000')
  if (SANDBOX_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    headers.set('Content-Security-Policy', "sandbox; default-src 'none'")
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
    const refusal = await accessRefusal(url, cleanHeaders, env)
    if (refusal) return withSecurityHeaders(refusal, url.pathname)
    if ((request.method === 'GET' || request.method === 'HEAD') && isStaticAssetPath(url.pathname)) {
      const assetReq = request.headers.has(ACCESS_VERIFIED_HEADER) ? new Request(request, { headers: cleanHeaders }) : request
      const file = await env.ASSETS.fetch(assetReq)
      if (file.status !== 404) return withSecurityHeaders(file, url.pathname)
    }
    stampAccessVerified(cleanHeaders)
    const forwarded = new Request(request, { headers: cleanHeaders })
    return withSecurityHeaders(await openNext.fetch(forwarded, env, ctx), url.pathname)
  },
}
