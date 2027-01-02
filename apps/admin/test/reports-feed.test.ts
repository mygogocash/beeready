import { describe, expect, it } from 'vitest'

import { fetchReports, groupReports } from '../src/lib/reports-feed'

const r = (id: string, questionId: string, reason: string, note: string | null, createdAt: number) => ({ id, questionId, reason, note, createdAt })

describe('reports feed', () => {
  it('groups by question, most reported first, with the newest notes first', () => {
    const groups = groupReports([r('1', 'q-a', 'typo', 'old', 1), r('2', 'q-b', 'unclear', null, 5), r('3', 'q-a', 'typo', ' new ', 9), r('4', 'q-a', 'wrong-answer', '', 3)])
    expect(groups.map((g) => g.questionId)).toEqual(['q-a', 'q-b'])
    expect(groups[0]).toMatchObject({ count: 3, latest: 9, reasons: { typo: 2, 'wrong-answer': 1 } })
    expect(groups[0].notes.map((n) => n.note)).toEqual(['new', 'old'])
  })

  it('uses a null-prototype reasons map to prevent prototype pollution', () => {
    const groups = groupReports([r('1', 'q-a', '__proto__', null, 1), r('2', 'q-a', 'constructor', null, 2)])
    expect(Object.getPrototypeOf(groups[0].reasons)).toBeNull()
    expect(groups[0].reasons.__proto__).toBe(1)
    expect(groups[0].reasons.constructor).toBe(1)
  })

  it('is off without a URL and a token, and sends the token as a bearer with manual redirect and timeout', async () => {
    expect(await fetchReports({})).toEqual({ state: 'off' })
    expect(await fetchReports({ REPORTS_FEED_URL: 'https://x.test/api/admin/reports' })).toEqual({ state: 'off' })
    let seen: { url: string; auth: string | null; redirect?: RequestRedirect; hasSignal: boolean } | null = null
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, auth: new Headers(init.headers).get('authorization'), redirect: init.redirect, hasSignal: Boolean(init.signal) }
      return new Response(JSON.stringify({ reports: [r('1', 'q-a', 'typo', null, 1)] }))
    }) as unknown as typeof fetch
    const out = await fetchReports({ REPORTS_FEED_URL: 'https://x.test/api/admin/reports', REPORTS_READ_TOKEN: 'tok' }, fake)
    expect(out).toEqual({ state: 'ok', reports: [r('1', 'q-a', 'typo', null, 1)] })
    expect(seen).toEqual({ url: 'https://x.test/api/admin/reports', auth: 'Bearer tok', redirect: 'manual', hasSignal: true })
  })

  it('rejects non-https URLs, credentials, and unexpected pathnames before fetching', async () => {
    let called = false
    const fake = (async () => {
      called = true
      return new Response('{}')
    }) as unknown as typeof fetch
    for (const url of [
      'http://x.test/api/admin/reports',
      'https://x.test/feed',
      'https://x.test/api/admin/reports/extra',
      'https://user:pass@x.test/api/admin/reports',
      'not-a-url',
    ]) {
      expect(await fetchReports({ REPORTS_FEED_URL: url, REPORTS_READ_TOKEN: 'tok' }, fake), url).toEqual({
        state: 'error',
        message: 'The reports feed URL is invalid.',
      })
    }
    expect(called).toBe(false)
  })

  it('reports an error instead of throwing', async () => {
    const env = { REPORTS_FEED_URL: 'https://x.test/api/admin/reports', REPORTS_READ_TOKEN: 'tok' }
    expect(await fetchReports(env, (async () => new Response('no', { status: 401 })) as unknown as typeof fetch)).toEqual({ state: 'error', message: 'The app answered 401.' })
    expect(await fetchReports(env, (async () => { throw new Error('down') }) as unknown as typeof fetch)).toMatchObject({ state: 'error' })
  })

  it('prefers REPORTS_READ_TOKEN, supports ADMIN_READ_TOKEN fallback, routes via APP_WORKER, and sanitizes X-Admin-Operator', async () => {
    const seen: { auth: string | null; op: string | null }[] = []
    let fallbackCalled = false
    const binding = {
      async fetch(_input: RequestInfo | URL, init?: RequestInit) {
        const h = new Headers(init?.headers)
        seen.push({ auth: h.get('authorization'), op: h.get('x-admin-operator') })
        return new Response(JSON.stringify({ reports: [] }))
      },
    }
    const fallback = (async () => {
      fallbackCalled = true
      return new Response(JSON.stringify({ reports: [] }))
    }) as unknown as typeof fetch

    expect(
      await fetchReports(
        {
          REPORTS_FEED_URL: 'https://x.test/api/admin/reports',
          REPORTS_READ_TOKEN: 'rep-tok',
          ADMIN_READ_TOKEN: 'adm-read-tok',
          APP_WORKER: binding as unknown as { fetch: typeof fetch },
        },
        fallback,
        'ops@beeready.ing\r\nbad',
      ),
    ).toEqual({ state: 'ok', reports: [] })
    expect(
      await fetchReports(
        {
          REPORTS_FEED_URL: 'https://x.test/api/admin/reports',
          ADMIN_READ_TOKEN: 'adm-read-tok',
          APP_WORKER: binding as unknown as { fetch: typeof fetch },
        },
        fallback,
      ),
    ).toEqual({ state: 'ok', reports: [] })
    expect(fallbackCalled).toBe(false)
    expect(seen).toEqual([
      { auth: 'Bearer rep-tok', op: 'ops@beeready.ingbad' },
      { auth: 'Bearer adm-read-tok', op: null },
    ])
  })
})
