// Worker entry (wrangler.jsonc "main"). It wraps the Worker that `opennextjs-cloudflare build`
// generates so that the Cloudflare Access check runs before anything is served, static files
// included: "assets.run_worker_first" sends every request here, and only a request with a valid
// Access token (src/lib/access-gate.ts) reaches the files in ASSETS or the Next server.
import openNext from './.open-next/worker.js'
import { accessRefusal } from './src/lib/access-gate.ts'

export * from './.open-next/worker.js'

export default {
  async fetch(request, env, ctx) {
    const refusal = await accessRefusal(new URL(request.url), request.headers, env)
    if (refusal) return refusal
    if (request.method === 'GET' || request.method === 'HEAD') {
      const file = await env.ASSETS.fetch(request)
      if (file.status !== 404) return file
    }
    return openNext.fetch(request, env, ctx)
  },
}
