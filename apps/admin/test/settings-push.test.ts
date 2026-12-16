import { describe, expect, it } from 'vitest'

import { pushSetting } from '../src/lib/settings-push'

describe('pushSetting', () => {
  const env = { REPORTS_FEED_URL: 'https://app.example/api/admin/reports', REPORTS_READ_TOKEN: 't' }
  it('is off without the feed address or token', async () => {
    expect(await pushSetting({}, 'full-sets', [])).toEqual({ state: 'off' })
  })
  it('PUTs to the settings address with the bearer token', async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const res = await pushSetting(env, 'full-sets', [{ setId: 'a', minutes: 90, confirmed: true }], (async (url: string, init: RequestInit) => ((seen = { url, init }), new Response('{}'))) as never)
    expect(res).toEqual({ state: 'sent' })
    expect(seen?.url).toBe('https://app.example/api/admin/kru-settings')
    expect(seen?.init.method).toBe('PUT')
    expect((seen?.init.headers as Record<string, string>).authorization).toBe('Bearer t')
  })
  it('reports an error answer and an unreachable app', async () => {
    expect(await pushSetting(env, 'k', [], (async () => new Response('', { status: 401 })) as never)).toEqual({ state: 'error', message: 'The app answered 401.' })
    expect((await pushSetting(env, 'k', [], (async () => { throw new Error('x') }) as never)).state).toBe('error')
  })
})
