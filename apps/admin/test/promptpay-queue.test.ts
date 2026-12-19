import { describe, expect, it } from 'vitest'

import {
  decidePromptPayReview,
  fetchPromptPaySlip,
  isValidOrderId,
  listPromptPayReviews,
  resolvePromptPayBaseUrl,
} from '../src/lib/promptpay-queue'

const VALID_ID = `pp_${'a1b2c3d4'.repeat(4)}`
const SECRET = 'super-secret-write-token'
const envFromReports = {
  REPORTS_FEED_URL: 'https://app.example/api/admin/reports',
  SETTINGS_WRITE_TOKEN: SECRET,
}
const envFromSettings = {
  SETTINGS_PUSH_URL: 'https://other.example/api/admin/kru-settings',
  SETTINGS_WRITE_TOKEN: SECRET,
}

const sampleOrder = {
  id: VALID_ID,
  userId: 'usr_123',
  email: 'learner@example.test',
  plan: 'kru-pro-90d',
  amountThb: 399,
  slipAmount: 390,
  reason: 'amount',
  hasSlip: true,
  createdAt: 1700000000000,
  checkedAt: 1700000005000,
}

describe('resolvePromptPayBaseUrl', () => {
  it('derives /api/admin/promptpay and /admin/promptpay from SETTINGS_PUSH_URL', () => {
    expect(resolvePromptPayBaseUrl({ SETTINGS_PUSH_URL: 'https://app.example/api/admin/kru-settings' })).toBe(
      'https://app.example/api/admin/promptpay',
    )
    expect(resolvePromptPayBaseUrl({ SETTINGS_PUSH_URL: 'https://app.example/admin/kru-settings?foo=1#bar' })).toBe(
      'https://app.example/admin/promptpay',
    )
  })

  it('falls back to exact /admin/reports replacement on REPORTS_FEED_URL when SETTINGS_PUSH_URL is unset', () => {
    expect(resolvePromptPayBaseUrl({ REPORTS_FEED_URL: 'https://app.example/api/admin/reports' })).toBe(
      'https://app.example/api/admin/promptpay',
    )
    expect(resolvePromptPayBaseUrl({ REPORTS_FEED_URL: 'https://app.example/admin/reports/' })).toBe(
      'https://app.example/admin/promptpay',
    )
    expect(
      resolvePromptPayBaseUrl({
        SETTINGS_PUSH_URL: 'https://first.example/api/admin/kru-settings',
        REPORTS_FEED_URL: 'https://second.example/api/admin/reports',
      }),
    ).toBe('https://first.example/api/admin/promptpay')
  })

  it('rejects non-https, invalid URLs, and unexpected pathnames', () => {
    expect(resolvePromptPayBaseUrl({})).toBeNull()
    expect(resolvePromptPayBaseUrl({ SETTINGS_PUSH_URL: 'http://app.example/api/admin/kru-settings' })).toBeNull()
    expect(resolvePromptPayBaseUrl({ SETTINGS_PUSH_URL: 'https://app.example/api/admin/other' })).toBeNull()
    expect(resolvePromptPayBaseUrl({ SETTINGS_PUSH_URL: 'https://app.example/prefix/api/admin/kru-settings' })).toBeNull()
    expect(resolvePromptPayBaseUrl({ REPORTS_FEED_URL: 'http://app.example/api/admin/reports' })).toBeNull()
    expect(resolvePromptPayBaseUrl({ REPORTS_FEED_URL: 'https://app.example/api/admin/reports/evil' })).toBeNull()
    expect(resolvePromptPayBaseUrl({ REPORTS_FEED_URL: 'https://app.example/foo/admin/reports' })).toBeNull()
    expect(resolvePromptPayBaseUrl({ REPORTS_FEED_URL: 'not-a-url' })).toBeNull()
  })
})

describe('isValidOrderId', () => {
  it('accepts only pp_ followed by 32 lowercase hex characters', () => {
    expect(isValidOrderId(VALID_ID)).toBe(true)
    expect(isValidOrderId(`pp_${'A1B2C3D4'.repeat(4)}`)).toBe(false)
    expect(isValidOrderId(`pp_${'a1b2c3d4'.repeat(3)}`)).toBe(false)
    expect(isValidOrderId(`pp_${'a'.repeat(31)}z`)).toBe(false)
    expect(isValidOrderId(`../${VALID_ID}`)).toBe(false)
    expect(isValidOrderId(`${VALID_ID}/slip`)).toBe(false)
    expect(isValidOrderId('')).toBe(false)
  })
})

describe('promptpay queue client', () => {
  it('returns off without URL or dedicated SETTINGS_WRITE_TOKEN', async () => {
    expect(await listPromptPayReviews({})).toEqual({ state: 'off' })
    expect(
      await listPromptPayReviews({
        REPORTS_FEED_URL: 'https://app.example/api/admin/reports',
        REPORTS_READ_TOKEN: 'read-only',
      }),
    ).toEqual({ state: 'off' })
    expect(await fetchPromptPaySlip({}, VALID_ID)).toEqual({ state: 'off' })
    expect(await decidePromptPayReview({}, VALID_ID, { action: 'approve' })).toEqual({ state: 'off' })
  })

  it('rejects invalid order IDs before invoking fetch', async () => {
    let called = false
    const fake = (async () => {
      called = true
      return new Response('{}')
    }) as unknown as typeof fetch
    expect(await fetchPromptPaySlip(envFromReports, 'pp_bad', fake)).toEqual({
      state: 'error',
      status: 400,
      message: 'Invalid order ID.',
    })
    expect(await decidePromptPayReview(envFromReports, '../evil', { action: 'approve' }, fake)).toEqual({
      state: 'error',
      message: 'Invalid order ID.',
    })
    expect(called).toBe(false)
  })

  it('lists review orders with bearer auth, manual redirect, no-store, and timeout signal', async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const res = await listPromptPayReviews(envFromReports, (async (url: string, init: RequestInit) => {
      seen = { url, init }
      return new Response(JSON.stringify({ orders: [sampleOrder] }))
    }) as unknown as typeof fetch)

    expect(res).toEqual({ state: 'ok', orders: [sampleOrder] })
    expect(seen?.url).toBe('https://app.example/api/admin/promptpay')
    expect(seen?.init.method).toBe('GET')
    expect(seen?.init.redirect).toBe('manual')
    expect(seen?.init.cache).toBe('no-store')
    expect(seen?.init.signal).toBeDefined()
    expect(new Headers(seen?.init.headers).get('authorization')).toBe(`Bearer ${SECRET}`)
  })

  it('handles list errors, redirects, malformed payloads, and network failures without leaking token', async () => {
    expect(
      await listPromptPayReviews(envFromReports, (async () => new Response(SECRET, { status: 401 })) as unknown as typeof fetch),
    ).toEqual({ state: 'error', message: 'The app answered 401.' })
    expect(
      await listPromptPayReviews(envFromReports, (async () => new Response('', { status: 302 })) as unknown as typeof fetch),
    ).toEqual({ state: 'error', message: 'The app answered 302.' })
    expect(
      await listPromptPayReviews(
        envFromReports,
        (async () => new Response(JSON.stringify({ orders: [{ bad: true }] }))) as unknown as typeof fetch,
      ),
    ).toEqual({ state: 'error', message: 'The app sent an unexpected answer.' })
    const net = await listPromptPayReviews(
      envFromReports,
      (async () => {
        throw new Error(`boom ${SECRET}`)
      }) as unknown as typeof fetch,
    )
    expect(net).toEqual({ state: 'error', message: 'The app could not be reached.' })
    expect(JSON.stringify(net)).not.toContain(SECRET)
  })

  it('fetches slip image bytes and rejects non-raster content types', async () => {
    const imgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    let seenUrl = ''
    let seenAuth: string | null = null
    let seenRedirect: RequestRedirect | undefined
    const res = await fetchPromptPaySlip(envFromSettings, VALID_ID, (async (url: string, init: RequestInit) => {
      seenUrl = url
      seenAuth = new Headers(init.headers).get('authorization')
      seenRedirect = init.redirect
      return new Response(imgBytes, { headers: { 'content-type': 'image/png; charset=binary' } })
    }) as unknown as typeof fetch)

    expect(seenUrl).toBe(`https://other.example/api/admin/promptpay/${VALID_ID}/slip`)
    expect(seenAuth).toBe(`Bearer ${SECRET}`)
    expect(seenRedirect).toBe('manual')
    expect(res.state).toBe('ok')
    if (res.state === 'ok') {
      expect(res.contentType).toBe('image/png')
      expect(new Uint8Array(res.bytes)).toEqual(imgBytes)
    }

    expect(
      await fetchPromptPaySlip(
        envFromSettings,
        VALID_ID,
        (async () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } })) as unknown as typeof fetch,
      ),
    ).toEqual({ state: 'error', status: 502, message: 'The app sent an unexpected image type.' })

    const heicBytes = new Uint8Array([0x00, 0x00, 0x00, 0x18])
    const heic = await fetchPromptPaySlip(
      envFromSettings,
      VALID_ID,
      (async () => new Response(heicBytes, { headers: { 'content-type': 'image/heic; charset=binary' } })) as unknown as typeof fetch,
    )
    expect(heic.state).toBe('ok')
    if (heic.state === 'ok') {
      expect(heic.contentType).toBe('image/heic')
      expect(new Uint8Array(heic.bytes)).toEqual(heicBytes)
    }

    expect(
      await fetchPromptPaySlip(
        envFromSettings,
        VALID_ID,
        (async () => new Response('', { status: 404 })) as unknown as typeof fetch,
      ),
    ).toEqual({ state: 'error', status: 404, message: 'The app answered 404.' })
  })

  it('forwards approve and reject decisions and validates payloads', async () => {
    const calls: { url: string; method?: string; body?: string; auth: string | null; redirect?: RequestRedirect }[] = []
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({
        url,
        method: init.method,
        body: String(init.body ?? ''),
        auth: new Headers(init.headers).get('authorization'),
        redirect: init.redirect,
      })
      const parsed = JSON.parse(String(init.body)) as { action: string; reason?: string }
      return new Response(
        JSON.stringify(
          parsed.action === 'approve'
            ? { ok: true, status: 'paid' }
            : { ok: true, status: 'rejected', reason: parsed.reason },
        ),
      )
    }) as unknown as typeof fetch

    expect(await decidePromptPayReview(envFromSettings, VALID_ID, { action: 'approve' }, fake)).toEqual({
      state: 'ok',
      status: 'paid',
    })
    expect(
      await decidePromptPayReview(envFromSettings, VALID_ID, { action: 'reject', reason: 'duplicate' }, fake),
    ).toEqual({
      state: 'ok',
      status: 'rejected',
      reason: 'duplicate',
    })

    expect(calls).toEqual([
      {
        url: `https://other.example/api/admin/promptpay/${VALID_ID}/decide`,
        method: 'POST',
        body: JSON.stringify({ action: 'approve' }),
        auth: `Bearer ${SECRET}`,
        redirect: 'manual',
      },
      {
        url: `https://other.example/api/admin/promptpay/${VALID_ID}/decide`,
        method: 'POST',
        body: JSON.stringify({ action: 'reject', reason: 'duplicate' }),
        auth: `Bearer ${SECRET}`,
        redirect: 'manual',
      },
    ])

    expect(
      await decidePromptPayReview(
        envFromSettings,
        VALID_ID,
        { action: 'reject', reason: 'invalid' as never },
        fake,
      ),
    ).toEqual({ state: 'error', message: 'Unknown rejection reason.' })

    expect(
      await decidePromptPayReview(
        envFromSettings,
        VALID_ID,
        { action: 'approve' },
        (async () => new Response(JSON.stringify({ ok: false }))) as unknown as typeof fetch,
      ),
    ).toEqual({ state: 'error', message: 'The app sent an unexpected answer.' })

    expect(
      await decidePromptPayReview(
        envFromSettings,
        VALID_ID,
        { action: 'approve' },
        (async () => new Response('', { status: 302 })) as unknown as typeof fetch,
      ),
    ).toEqual({ state: 'error', message: 'The app answered 302.' })

    expect(
      await decidePromptPayReview(
        envFromSettings,
        VALID_ID,
        { action: 'approve' },
        (async () => new Response(JSON.stringify({ error: 'duplicate_slip' }), { status: 409 })) as unknown as typeof fetch,
      ),
    ).toEqual({ state: 'error', message: 'This slip was already used on another order (duplicate).' })

    expect(
      await decidePromptPayReview(
        envFromSettings,
        VALID_ID,
        { action: 'approve' },
        (async () => new Response(JSON.stringify({ error: 'not_in_review' }), { status: 409 })) as unknown as typeof fetch,
      ),
    ).toEqual({ state: 'error', message: 'This order is no longer waiting for review. Reload the page.' })

    expect(
      await decidePromptPayReview(
        envFromSettings,
        VALID_ID,
        { action: 'approve' },
        (async () => new Response('conflict', { status: 409 })) as unknown as typeof fetch,
      ),
    ).toEqual({ state: 'error', message: 'The app answered 409.' })
  })
})
