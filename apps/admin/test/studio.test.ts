import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose'
import { describe, expect, it } from 'vitest'

import { accessConfig, accessToken, verifyAccessToken } from '../src/lib/cloudflare-access'
import { lexicalText } from '../src/lib/packs'
import { MOVES, canEditContent } from '../src/studio/questions'
import { stemFromText, stemIsPlain, textFromStem } from '../src/studio/stem'

const config = { teamDomain: 'team.cloudflareaccess.com', aud: 'app-aud' }

async function keys() {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }
  const sign = (claims: { iss?: string; aud?: string; exp?: string }, key = privateKey) =>
    new SignJWT({ email: 'staff@example.com' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(claims.iss ?? `https://${config.teamDomain}`)
      .setAudience(claims.aud ?? config.aud)
      .setIssuedAt()
      .setExpirationTime(claims.exp ?? '5m')
      .sign(key)
  return { jwks: createLocalJWKSet({ keys: [jwk] }), sign }
}

describe('Cloudflare Access check', () => {
  it('is off without both vars (local development)', () => {
    expect(accessConfig({})).toBeNull()
    expect(accessConfig({ CF_ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com' })).toBeNull()
    expect(accessConfig({ CF_ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com/', CF_ACCESS_AUD: ' app-aud ' })).toEqual(config)
  })

  it('reads the token from the Access header, then the CF_Authorization cookie', () => {
    expect(accessToken(new Headers({ 'cf-access-jwt-assertion': 'a.b.c' }))).toBe('a.b.c')
    expect(accessToken(new Headers({ cookie: 'x=1; CF_Authorization=d.e.f; y=2' }))).toBe('d.e.f')
    expect(accessToken(new Headers())).toBeNull()
  })

  it('accepts only a signed, unexpired token for this team and application', async () => {
    const { jwks, sign } = await keys()
    expect(await verifyAccessToken(await sign({}), config, jwks)).toBe(true)
    expect(await verifyAccessToken(null, config, jwks)).toBe(false)
    expect(await verifyAccessToken('not-a-jwt', config, jwks)).toBe(false)
    expect(await verifyAccessToken(await sign({ aud: 'another-app' }), config, jwks)).toBe(false)
    expect(await verifyAccessToken(await sign({ iss: 'https://other.cloudflareaccess.com' }), config, jwks)).toBe(false)
    expect(await verifyAccessToken(await sign({ exp: '-1m' }), config, jwks)).toBe(false)
    const stranger = await generateKeyPair('RS256')
    expect(await verifyAccessToken(await sign({}, stranger.privateKey), config, jwks)).toBe(false)
  })
})

describe('studio stem text', () => {
  it('round-trips lines and **bold** terms through Lexical', () => {
    const text = 'ข้อใดคือ **คำตอบ** ที่ถูกต้อง\nบรรทัดที่สอง'
    const stem = stemFromText(text)
    expect(textFromStem(stem)).toBe(text)
    expect(stem.root.children[0].children.map((n) => n.format)).toEqual([0, 1, 0])
    expect(lexicalText(stem)).toContain('**คำตอบ**')
  })
})

describe('studio status buttons mirror the collection rules', () => {
  it('lets only editors and admins change drafts, and nobody change other statuses', () => {
    expect(canEditContent('editor', 'draft')).toBe(true)
    expect(canEditContent('admin', 'draft')).toBe(true)
    expect(canEditContent('reviewer', 'draft')).toBe(false)
    expect(canEditContent('admin', 'in-review')).toBe(false)
    expect(canEditContent('admin', 'published')).toBe(false)
  })

  it('offers each move only to the roles the hook allows', () => {
    const who = (from: 'draft' | 'in-review' | 'published', to: string) => MOVES[from].find((m) => m.to === to)?.roles
    expect(who('draft', 'in-review')).toEqual(['admin', 'editor'])
    expect(who('in-review', 'published')).toEqual(['admin', 'reviewer'])
    expect(who('in-review', 'draft')).toEqual(['admin', 'reviewer'])
    expect(who('published', 'draft')).toEqual(['admin'])
  })
})

describe('studio review fixes', () => {
  it('keeps unmatched double stars as typed', () => {
    const stem = stemFromText('Use ** twice and **bold** here')
    expect(lexicalText(stem).trim()).toBe('Use ** twice and **bold** here')
    expect(textFromStem(stemFromText('a ** b'))).toBe('a ** b')
  })

  it('knows which stems the plain editor can show exactly', () => {
    expect(stemIsPlain(stemFromText('one\n**two**'))).toBe(true)
    expect(stemIsPlain(null)).toBe(true)
    expect(stemIsPlain({ root: { children: [{ type: 'list', children: [] }] } })).toBe(false)
    expect(stemIsPlain({ root: { children: [{ type: 'paragraph', children: [{ type: 'text', text: 'x', format: 2 }] }] } })).toBe(false)
    expect(stemIsPlain({ root: { children: [{ type: 'paragraph', children: [{ type: 'link', children: [] }] }] } })).toBe(false)
  })

  it('treats a badly encoded Access cookie as no token', () => {
    expect(accessToken(new Headers({ cookie: 'CF_Authorization=%' }))).toBeNull()
    expect(accessToken(new Headers({ cookie: 'CF_Authorization=a%2Eb' }))).toBe('a.b')
  })
})

describe('plain stems keep paragraph layout', () => {
  it('locks a stem with an aligned or indented paragraph', () => {
    expect(stemIsPlain({ root: { children: [{ type: 'paragraph', format: 'center', children: [{ type: 'text', text: 'x', format: 0 }] }] } })).toBe(false)
    expect(stemIsPlain({ root: { children: [{ type: 'paragraph', format: '', indent: 1, children: [{ type: 'text', text: 'x', format: 0 }] }] } })).toBe(false)
  })
})

describe('Access gate before static files', () => {
  it('refuses a request without a token, and lets loopback and unconfigured requests in', async () => {
    const { accessRefusal } = await import('../src/lib/access-gate')
    const env = { CF_ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com', CF_ACCESS_AUD: 'aud' }
    const refused = await accessRefusal(new URL('https://admin.example.com/_next/static/app.js'), new Headers(), env)
    expect(refused?.status).toBe(403)
    expect(await accessRefusal(new URL('http://127.0.0.1:8788/_next/static/app.js'), new Headers(), env)).toBeNull()
    expect(await accessRefusal(new URL('https://admin.example.com/'), new Headers(), {})).toBeNull()
  })
})

describe('stems with literal ** stay locked', () => {
  it('locks a stem whose plain text holds ** (it would be read back as bold)', () => {
    const stem = { root: { children: [{ type: 'paragraph', children: [{ type: 'text', text: '2**3 + 2**4', format: 0 }] }] } }
    expect(stemIsPlain(stem)).toBe(false)
    expect(stemIsPlain(stemFromText('Compute **this**'))).toBe(true)
  })
})

describe('studio exam set labels and date formatting', () => {
  it('validates setId slugs and rejects invalid IDs in loadLiveSet', async () => {
    const { isValidSetId, SUBJECTS } = await import('../src/studio/exam-sets-labels')
    const { loadLiveSet } = await import('../src/studio/exam-sets')
    expect(SUBJECTS.length).toBeGreaterThan(0)
    expect(isValidSetId('a-full-1')).toBe(true)
    expect(isValidSetId('B-English-2')).toBe(true)
    expect(isValidSetId('../secret')).toBe(false)
    expect(isValidSetId('a/b')).toBe(false)
    expect(isValidSetId('a b')).toBe(false)
    expect(isValidSetId('-leading-dash')).toBe(false)
    expect(isValidSetId('')).toBe(false)
    expect(isValidSetId('a'.repeat(82))).toBe(false)
    const bad = await loadLiveSet('../secret')
    expect(bad).toEqual({ state: 'error', message: 'รหัสชุดข้อสอบไม่ถูกต้อง' })
  })

  it('formats Bangkok timestamps with the hoisted formatter and handles invalid dates', async () => {
    const { formatDate } = await import('../src/studio/questions')
    expect(formatDate('2026-12-24T06:05:00.000Z')).toBe('24/12/2026 · 13:05')
    expect(formatDate('')).toBe('')
    expect(formatDate(null)).toBe('')
    expect(formatDate('not-a-date')).toBe('')
  })
})
