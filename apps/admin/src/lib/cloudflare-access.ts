/**
 * Second lock behind Cloudflare Access. Access already stops anyone who has not signed in at the
 * edge; this check makes the admin itself refuse a request that did not come through Access (for
 * example a new hostname or route that the Access application does not cover yet).
 *
 * Access adds a signed JWT to every request it lets through (the `Cf-Access-Jwt-Assertion` header,
 * also kept in the `CF_Authorization` cookie). It is verified here against the team's public keys,
 * the team issuer and this application's AUD tag. Service-token requests (the smoke test) carry one
 * too. See https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'

export type AccessConfig = { teamDomain: string; aud: string }

const TEAM_DOMAIN_RE = /^[a-z0-9-]+\.cloudflareaccess\.com$/i

/** The Access settings from the Worker's vars, or null when they are not set or invalid. */
export function accessConfig(env: Record<string, string | undefined>): AccessConfig | null {
  const teamDomain = env.CF_ACCESS_TEAM_DOMAIN?.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '').toLowerCase()
  const aud = env.CF_ACCESS_AUD?.trim()
  if (!teamDomain || !aud || !TEAM_DOMAIN_RE.test(teamDomain)) return null
  return { teamDomain, aud }
}

/** The Access token of a request: the header Access sets, or its cookie. */
export function accessToken(headers: Headers): string | null {
  const header = headers.get('cf-access-jwt-assertion')?.trim()
  if (header) return header
  const cookie = headers.get('cookie') ?? ''
  const match = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(cookie)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

const keySets = new Map<string, JWTVerifyGetKey>()
const keysFor = (teamDomain: string) => {
  let keys = keySets.get(teamDomain)
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`))
    keySets.set(teamDomain, keys)
  }
  return keys
}

const VERIFIED_CACHE_MAX = 128
const VERIFIED_CACHE_TTL_MS = 60_000
const verifiedTokenCache = new Map<string, number>()
const customKeyIds = new WeakMap<JWTVerifyGetKey, number>()
let nextCustomKeyId = 1

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function cacheNamespace(keys: JWTVerifyGetKey, defaultKeys: JWTVerifyGetKey | undefined): string {
  if (keys === defaultKeys) return 'd:'
  let id = customKeyIds.get(keys)
  if (!id) {
    id = nextCustomKeyId++
    customKeyIds.set(keys, id)
  }
  return `c${id}:`
}

/** True when the token is a valid Access token for this application. */
export async function verifyAccessToken(token: string | null, config: AccessConfig, keys?: JWTVerifyGetKey) {
  if (!token) return false
  const activeKeys = keys ?? keysFor(config.teamDomain)
  const cacheKey = `${cacheNamespace(activeKeys, keySets.get(config.teamDomain))}${await sha256Hex(`${token}:${config.aud}:${config.teamDomain}`)}`
  const now = Date.now()
  const cachedExp = verifiedTokenCache.get(cacheKey)
  if (cachedExp !== undefined) {
    if (cachedExp > now) {
      verifiedTokenCache.delete(cacheKey)
      verifiedTokenCache.set(cacheKey, cachedExp)
      return true
    }
    verifiedTokenCache.delete(cacheKey)
  }
  try {
    const { payload } = await jwtVerify(token, activeKeys, { issuer: `https://${config.teamDomain}`, audience: config.aud, algorithms: ['RS256'] })
    const expMs = typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp * 1000 : 0
    const ttl = Math.min(VERIFIED_CACHE_TTL_MS, expMs - now)
    if (ttl > 0) {
      verifiedTokenCache.delete(cacheKey)
      if (verifiedTokenCache.size >= VERIFIED_CACHE_MAX) {
        const oldest = verifiedTokenCache.keys().next().value
        if (oldest !== undefined) verifiedTokenCache.delete(oldest)
      }
      verifiedTokenCache.set(cacheKey, now + ttl)
    }
    return true
  } catch (error) {
    const code = error && typeof error === 'object' ? String((error as { code?: unknown }).code ?? '') : ''
    const isJwtError = code.startsWith('ERR_JWT_') || code.startsWith('ERR_JWS_')
    if (!isJwtError) {
      console.error(JSON.stringify({ level: 'error', msg: 'Cloudflare Access verification failed (non-JWT error)', code: code || undefined, error: error instanceof Error ? error.name : 'UnknownError' }))
    }
    return false
  }
}
