import { accessConfig, accessToken, verifyAccessToken } from './cloudflare-access'

const isLoopback = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1'

export type AccessCheckResult = { refusal: Response | null; verified: boolean }

/**
 * Checks whether a request came through Cloudflare Access, returning a 403 refusal when blocked
 * and `verified: true` strictly when a real Cloudflare Access JWT was cryptographically verified.
 * Fails closed (403) when Access vars are missing (and on loopback hosts) unless explicitly in
 * `test`, `development`, or `ALLOW_LOCAL_NO_ACCESS=1`.
 */
export async function checkAccess(url: URL, headers: Headers, env: Record<string, unknown>): Promise<AccessCheckResult> {
  const allowLocalNoAccess =
    process.env.ALLOW_LOCAL_NO_ACCESS === '1' ||
    process.env.NODE_ENV === 'test' ||
    process.env.NODE_ENV === 'development'
  const isProd = !allowLocalNoAccess
  const config = accessConfig({
    CF_ACCESS_TEAM_DOMAIN: typeof env.CF_ACCESS_TEAM_DOMAIN === 'string' ? env.CF_ACCESS_TEAM_DOMAIN : undefined,
    CF_ACCESS_AUD: typeof env.CF_ACCESS_AUD === 'string' ? env.CF_ACCESS_AUD : undefined,
  })
  if (!config) {
    if (isProd) {
      return {
        refusal: new Response('Cloudflare Access is not configured.', {
          status: 403,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
        }),
        verified: false,
      }
    }
    return { refusal: null, verified: false }
  }
  if (!isProd && isLoopback(url.hostname)) return { refusal: null, verified: false }
  if (await verifyAccessToken(accessToken(headers), config)) return { refusal: null, verified: true }
  return {
    refusal: new Response('Sign in through Cloudflare Access to use the BeeReady admin.', {
      status: 403,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    }),
    verified: false,
  }
}

/**
 * The 403 for a request that did not come through Cloudflare Access, or null to let it in.
 * Used by Next middleware as a second check when worker.mjs did not stamp a verified JWT.
 */
export async function accessRefusal(url: URL, headers: Headers, env: Record<string, unknown>): Promise<Response | null> {
  return (await checkAccess(url, headers, env)).refusal
}

export const ACCESS_VERIFIED_HEADER = 'x-beeready-access-verified'
const VERIFIED_TOKEN_KEY = Symbol.for('beeready.admin.accessVerifiedToken')

function getOrCreateVerifiedToken(): string {
  const g = globalThis as Record<symbol, unknown>
  if (typeof g[VERIFIED_TOKEN_KEY] === 'string') return g[VERIFIED_TOKEN_KEY]
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  g[VERIFIED_TOKEN_KEY] = token
  return token
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** Stamps an internal per-isolate random token after worker.mjs verifies Cloudflare Access. */
export function stampAccessVerified(headers: Headers): void {
  headers.set(ACCESS_VERIFIED_HEADER, getOrCreateVerifiedToken())
}

/** True only when headers carry the exact per-isolate token minted by worker.mjs. */
export function isAccessVerifiedByWorker(headers: Headers): boolean {
  const expected = (globalThis as Record<symbol, unknown>)[VERIFIED_TOKEN_KEY]
  const provided = headers.get(ACCESS_VERIFIED_HEADER)
  if (typeof expected !== 'string' || !provided) return false
  return timingSafeEqualStr(provided, expected)
}

