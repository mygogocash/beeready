// Worker entry (wrangler.jsonc "main"). It wraps the Worker that `opennextjs-cloudflare build`
// generates so that the Cloudflare Access check runs before anything is served, static files
// included: "assets.run_worker_first" sends every request here, and only a request with a valid
// Access token (src/lib/access-gate.ts) reaches the files in ASSETS or the Next server.
import openNext from './.open-next/worker.js'
import { accessRefusal } from './src/lib/access-gate.ts'

export * from './.open-next/worker.js'

function withSecurityHeaders(response, pathname) {
  const headers = new Headers(response.headers)
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('X-Frame-Options', 'DENY')
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  headers.set('Strict-Transport-Security', 'max-age=31536000')
  if (pathname.startsWith('/api/media/file/')) {
    headers.set('Content-Security-Policy', 'sandbox')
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
    const refusal = await accessRefusal(url, request.headers, env)
    if (refusal) return withSecurityHeaders(refusal, url.pathname)
    if (request.method === 'GET' || request.method === 'HEAD') {
      const file = await env.ASSETS.fetch(request)
      if (file.status !== 404) return withSecurityHeaders(file, url.pathname)
    }
    return withSecurityHeaders(await openNext.fetch(request, env, ctx), url.pathname)
  },
}
