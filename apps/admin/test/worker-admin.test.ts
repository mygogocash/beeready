import { describe, expect, it } from 'vitest'

import { isLearnerId, isLearnerList } from '@/lib/learners'
import { workerAdmin, workerAdminUrl } from '@/lib/worker-admin'

const env = { SETTINGS_PUSH_URL: 'https://app.example/api/admin/kru-settings', SETTINGS_WRITE_TOKEN: 'tok' }

describe('worker admin client', () => {
  it('keeps the query string out of the path', () => {
    expect(workerAdminUrl(env, 'learners?q=mali&page=2')).toBe('https://app.example/api/admin/learners?q=mali&page=2')
    expect(workerAdminUrl(env, 'learners/abc12345/grant')).toBe('https://app.example/api/admin/learners/abc12345/grant')
  })

  it('sends the token and checks the answer', async () => {
    const calls: [string, RequestInit][] = []
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push([url, init])
      return new Response(JSON.stringify({ counts: { all: 0 }, rows: [], page: 1, pages: 1 }), { status: 200 })
    }) as unknown as typeof fetch
    const res = await workerAdmin(env, 'learners', isLearnerList, { method: 'DELETE' }, fetcher)
    expect(res.state).toBe('ok')
    expect((calls[0]![1].headers as Record<string, string>).authorization).toBe('Bearer tok')
    expect(calls[0]![1].method).toBe('DELETE')
    expect(await workerAdmin({}, 'learners', isLearnerList, {}, fetcher)).toEqual({ state: 'off' })
  })

  it('rejects path traversal segments and backslashes', () => {
    expect(workerAdminUrl(env, '../secret')).toBeNull()
    expect(workerAdminUrl(env, 'learners/../secret')).toBeNull()
    expect(workerAdminUrl(env, 'learners/%2e%2e/secret')).toBeNull()
    expect(workerAdminUrl(env, 'learners/./secret')).toBeNull()
    expect(workerAdminUrl(env, 'learners\\secret')).toBeNull()
  })

  it('accepts only learner ids', () => {
    expect(isLearnerId('10FuBCJp3FcIMG2S8wuVrEAuiu9v6Y8T')).toBe(true)
    expect(isLearnerId('../x')).toBe(false)
  })
})
