import { accessConfig, accessToken, verifyAccessToken } from './cloudflare-access'

const isLoopback = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1'

/**
 * The 403 for a request that did not come through Cloudflare Access, or null to let it in.
 * In production, fails closed (403) when the Access vars are missing and never bypasses for
 * loopback hosts. Outside production (`next dev` / local tests), skips when vars are missing or
 * on a loopback host. Used by worker.mjs (before static files) and Next middleware.
 */
export async function accessRefusal(url: URL, headers: Headers, env: Record<string, unknown>): Promise<Response | null> {
  const isProd = process.env.NODE_ENV === 'production'
  const config = accessConfig({
    CF_ACCESS_TEAM_DOMAIN: typeof env.CF_ACCESS_TEAM_DOMAIN === 'string' ? env.CF_ACCESS_TEAM_DOMAIN : undefined,
    CF_ACCESS_AUD: typeof env.CF_ACCESS_AUD === 'string' ? env.CF_ACCESS_AUD : undefined,
  })
  if (!config) {
    if (isProd) {
      return new Response('Cloudflare Access is not configured.', {
        status: 403,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      })
    }
    return null
  }
  if (!isProd && isLoopback(url.hostname)) return null
  if (await verifyAccessToken(accessToken(headers), config)) return null
  return new Response('Sign in through Cloudflare Access to use the BeeReady admin.', {
    status: 403,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })
}
