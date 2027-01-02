import { describe, expect, it } from 'vitest'

import { pushSetting } from '../src/lib/settings-push'

describe('pushSetting', () => {
  const env = { REPORTS_FEED_URL: 'https://app.example/api/admin/reports', SETTINGS_WRITE_TOKEN: 't' }
  it('is off without the url or dedicated SETTINGS_WRITE_TOKEN (does not fall back to REPORTS_READ_TOKEN)', async () => {
    expect(await pushSetting({}, 'full-sets', [])).toEqual({ state: 'off' })
    expect(await pushSetting({ REPORTS_FEED_URL: 'https://app.example/api/admin/reports', REPORTS_READ_TOKEN: 'read-only' }, 'full-sets', [])).toEqual({ state: 'off' })
  })
  it('PUTs to the fallback settings address derived from /admin/reports with bearer token, manual redirect, and timeout signal', async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const res = await pushSetting(env, 'full-sets', [{ setId: 'a', minutes: 90, confirmed: true }], (async (url: string, init: RequestInit) => ((seen = { url, init }), new Response('{}'))) as never)
    expect(res).toEqual({ state: 'sent' })
    expect(seen?.url).toBe('https://app.example/api/admin/kru-settings')
    expect(seen?.init.method).toBe('PUT')
    expect(seen?.init.redirect).toBe('manual')
    expect(seen?.init.signal).toBeDefined()
    expect((seen?.init.headers as Record<string, string>).authorization).toBe('Bearer t')
  })
  it('uses explicit SETTINGS_PUSH_URL and rejects non-https or wrong pathnames', async () => {
    let seenUrl = ''
    const res = await pushSetting(
      { SETTINGS_PUSH_URL: 'https://other.example/api/admin/kru-settings', SETTINGS_WRITE_TOKEN: 'w' },
      'sessions',
      { maxDevices: 3 },
      (async (url: string) => ((seenUrl = url), new Response('{}'))) as never,
    )
    expect(res).toEqual({ state: 'sent' })
    expect(seenUrl).toBe('https://other.example/api/admin/kru-settings')

    expect((await pushSetting({ SETTINGS_PUSH_URL: 'http://app.example/api/admin/kru-settings', SETTINGS_WRITE_TOKEN: 'w' }, 'sessions', {})).state).toBe('error')
    expect((await pushSetting({ SETTINGS_PUSH_URL: 'https://app.example/api/admin/other', SETTINGS_WRITE_TOKEN: 'w' }, 'sessions', {})).state).toBe('error')
    expect((await pushSetting({ REPORTS_FEED_URL: 'https://app.example/api/admin/reports/evil', SETTINGS_WRITE_TOKEN: 'w' }, 'sessions', {})).state).toBe('error')
  })
  it('reports an error answer, redirect, and unreachable app', async () => {
    expect(await pushSetting(env, 'k', [], (async () => new Response('', { status: 401 })) as never)).toEqual({ state: 'error', message: 'The app answered 401.' })
    expect(await pushSetting(env, 'k', [], (async () => new Response('', { status: 302 })) as never)).toEqual({ state: 'error', message: 'The app answered 302.' })
    expect((await pushSetting(env, 'k', [], (async () => { throw new Error('x') }) as never)).state).toBe('error')
  })
  it('routes through APP_WORKER, forwards sanitized X-Admin-Operator, and refuses read/slips/learners tokens', async () => {
    expect(
      await pushSetting(
        {
          SETTINGS_PUSH_URL: 'https://app.example/api/admin/kru-settings',
          ADMIN_READ_TOKEN: 'r',
          ADMIN_SLIPS_TOKEN: 's',
          ADMIN_LEARNER_MUTATE_TOKEN: 'l',
        },
        'sessions',
        {},
      ),
    ).toEqual({ state: 'off' })

    let seen: { auth: string | null; op: string | null } | undefined
    let fallbackCalled = false
    const binding = {
      async fetch(_input: RequestInfo | URL, init?: RequestInit) {
        const h = new Headers(init?.headers)
        seen = { auth: h.get('authorization'), op: h.get('x-admin-operator') }
        return new Response('{}')
      },
    }
    const res = await pushSetting(
      { ...env, ADMIN_READ_TOKEN: 'r', APP_WORKER: binding as unknown as { fetch: typeof fetch } },
      'sessions',
      { maxDevices: 2 },
      (async () => {
        fallbackCalled = true
        return new Response('{}')
      }) as unknown as typeof fetch,
      'owner@beeready.ing\n',
    )
    expect(res).toEqual({ state: 'sent' })
    expect(fallbackCalled).toBe(false)
    expect(seen).toEqual({ auth: 'Bearer t', op: 'owner@beeready.ing' })
  })
})
