import { afterEach, describe, expect, it, vi } from 'vitest'

import { ACCESS_VERIFIED_HEADER, accessRefusal, checkAccess, isAccessVerifiedByWorker, stampAccessVerified } from '../src/lib/access-gate'
import { accessConfig, accessToken, verifyAccessToken } from '../src/lib/cloudflare-access'

describe('access-gate fail-closed', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('fails closed (403) in production or when NODE_ENV is unset and Access config is missing', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const res = await accessRefusal(new URL('https://admin.example/'), new Headers(), {})
    expect(res?.status).toBe(403)
    expect(res?.headers.get('cache-control')).toBe('no-store')

    vi.stubEnv('NODE_ENV', '')
    const unsetRes = await checkAccess(new URL('https://admin.example/'), new Headers(), {})
    expect(unsetRes.refusal?.status).toBe(403)
    expect(unsetRes.verified).toBe(false)
    const unsetLoopback = await checkAccess(new URL('http://localhost:3001/'), new Headers(), {
      CF_ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com',
      CF_ACCESS_AUD: 'aud-tag',
    })
    expect(unsetLoopback.refusal?.status).toBe(403)
    expect(unsetLoopback.verified).toBe(false)
  })

  it('does not bypass loopback hosts in production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const res = await accessRefusal(new URL('http://localhost:3001/'), new Headers(), {
      CF_ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com',
      CF_ACCESS_AUD: 'aud-tag',
    })
    expect(res?.status).toBe(403)
  })

  it('allows missing config or loopback only in test, development, or ALLOW_LOCAL_NO_ACCESS=1 without setting verified', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    expect(await checkAccess(new URL('http://localhost:3001/'), new Headers(), {})).toEqual({ refusal: null, verified: false })
    expect(
      await checkAccess(new URL('http://localhost:3001/'), new Headers(), {
        CF_ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com',
        CF_ACCESS_AUD: 'aud-tag',
      }),
    ).toEqual({ refusal: null, verified: false })

    vi.stubEnv('NODE_ENV', '')
    vi.stubEnv('ALLOW_LOCAL_NO_ACCESS', '1')
    expect(await checkAccess(new URL('http://localhost:3001/'), new Headers(), {})).toEqual({ refusal: null, verified: false })
  })

  it('rejects forged or missing internal worker verification headers and accepts only stamped isolate tokens', () => {
    const forged = new Headers({ [ACCESS_VERIFIED_HEADER]: 'true' })
    expect(isAccessVerifiedByWorker(forged)).toBe(false)
    expect(isAccessVerifiedByWorker(new Headers())).toBe(false)

    const stamped = new Headers()
    stampAccessVerified(stamped)
    const token = stamped.get(ACCESS_VERIFIED_HEADER)
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    expect(isAccessVerifiedByWorker(stamped)).toBe(true)

    const wrong = new Headers({ [ACCESS_VERIFIED_HEADER]: '0'.repeat(64) })
    expect(isAccessVerifiedByWorker(wrong)).toBe(false)
  })
})

describe('cloudflare-access hardening', () => {
  it('validates teamDomain strictly against *.cloudflareaccess.com', () => {
    expect(accessConfig({ CF_ACCESS_TEAM_DOMAIN: 'gogocash.cloudflareaccess.com', CF_ACCESS_AUD: 'abc' })).toEqual({
      teamDomain: 'gogocash.cloudflareaccess.com',
      aud: 'abc',
    })
    expect(accessConfig({ CF_ACCESS_TEAM_DOMAIN: 'https://GoGoCash.cloudflareaccess.com/', CF_ACCESS_AUD: 'abc' })).toEqual({
      teamDomain: 'gogocash.cloudflareaccess.com',
      aud: 'abc',
    })
    expect(accessConfig({ CF_ACCESS_TEAM_DOMAIN: 'evil.example.com', CF_ACCESS_AUD: 'abc' })).toBeNull()
    expect(accessConfig({ CF_ACCESS_TEAM_DOMAIN: 'a.b.cloudflareaccess.com', CF_ACCESS_AUD: 'abc' })).toBeNull()
    expect(accessConfig({ CF_ACCESS_TEAM_DOMAIN: 'gogocash.cloudflareaccess.com/evil', CF_ACCESS_AUD: 'abc' })).toBeNull()
  })

  it('trims cf-access-jwt-assertion header', () => {
    const headers = new Headers({ 'cf-access-jwt-assertion': '  my.jwt.token  ' })
    expect(accessToken(headers)).toBe('my.jwt.token')
  })

  it('logs non-JWT errors without logging tokens', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      // Syntactically valid compact RS256 JWS so jwtVerify calls the key fetcher.
      const secret = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJzZWNyZXQtdXNlciJ9.c2lnbmF0dXJl'
      const ok = await verifyAccessToken(secret, { teamDomain: 'team.cloudflareaccess.com', aud: 'aud' }, async () => {
        throw new TypeError('fetch failed')
      })
      expect(ok).toBe(false)
      expect(spy).toHaveBeenCalledTimes(1)
      expect(String(spy.mock.calls[0]?.[0])).not.toContain(secret)
    } finally {
      spy.mockRestore()
    }
  })
})
