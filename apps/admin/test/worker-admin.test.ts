import { describe, expect, it } from 'vitest'

import { isLearnerId, isLearnerList } from '@/lib/learners'
import {
  getAdminWorkerEnv,
  inferAdminScope,
  resolveScopedToken,
  resolveWorkerFetcher,
  sanitizeAdminOperator,
  workerAdmin,
  workerAdminUrl,
} from '@/lib/worker-admin'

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

  it('routes through APP_WORKER service binding preserving `this`, else falls back to HTTPS fetch', async () => {
    const bindingCalls: string[] = []
    const fallbackCalls: string[] = []
    const binding = {
      tag: 'bound',
      async fetch(this: { tag: string }, input: RequestInfo | URL) {
        if (this.tag !== 'bound') throw new Error('lost this binding')
        bindingCalls.push(String(input))
        return new Response(JSON.stringify({ counts: { all: 0 }, rows: [], page: 1, pages: 1 }), { status: 200 })
      },
    }
    const fallback = (async (input: RequestInfo | URL) => {
      fallbackCalls.push(String(input))
      return new Response(JSON.stringify({ counts: { all: 0 }, rows: [], page: 1, pages: 1 }), { status: 200 })
    }) as unknown as typeof fetch

    const boundFetcher = resolveWorkerFetcher({ ...env, APP_WORKER: binding as unknown as { fetch: typeof fetch } }, fallback)
    await boundFetcher('https://app.example/api/admin/learners')
    expect(bindingCalls).toEqual(['https://app.example/api/admin/learners'])
    expect(fallbackCalls).toEqual([])

    const res = await workerAdmin({ ...env, APP_WORKER: binding as unknown as { fetch: typeof fetch } }, 'learners', isLearnerList, {}, fallback)
    expect(res.state).toBe('ok')
    expect(bindingCalls).toHaveLength(2)
    expect(fallbackCalls).toEqual([])

    const unboundFetcher = resolveWorkerFetcher(env, fallback)
    await unboundFetcher('https://app.example/api/admin/learners')
    expect(fallbackCalls).toEqual(['https://app.example/api/admin/learners'])
  })

  it('resolves scoped tokens with legacy fallback and isolates settings scope', () => {
    const scopedEnv = {
      SETTINGS_PUSH_URL: 'https://app.example/api/admin/kru-settings',
      SETTINGS_WRITE_TOKEN: 'legacy-tok',
      ADMIN_READ_TOKEN: 'read-tok',
      ADMIN_SLIPS_TOKEN: 'slips-tok',
      ADMIN_LEARNER_MUTATE_TOKEN: 'learners-tok',
    }
    expect(resolveScopedToken(scopedEnv, 'read')).toBe('read-tok')
    expect(resolveScopedToken(scopedEnv, 'slips')).toBe('slips-tok')
    expect(resolveScopedToken(scopedEnv, 'learners')).toBe('learners-tok')
    expect(resolveScopedToken(scopedEnv, 'settings')).toBe('legacy-tok')

    const readOnlyEnv = { ADMIN_READ_TOKEN: 'read-tok', ADMIN_SLIPS_TOKEN: 'slips-tok', ADMIN_LEARNER_MUTATE_TOKEN: 'learners-tok' }
    expect(resolveScopedToken(readOnlyEnv, 'settings')).toBeUndefined()
    expect(resolveScopedToken({ SETTINGS_WRITE_TOKEN: 'legacy-tok' }, 'read')).toBe('legacy-tok')
    expect(resolveScopedToken({ SETTINGS_WRITE_TOKEN: 'legacy-tok' }, 'slips')).toBe('legacy-tok')
    expect(resolveScopedToken({ SETTINGS_WRITE_TOKEN: 'legacy-tok' }, 'learners')).toBe('legacy-tok')

    expect(inferAdminScope('overview', 'GET')).toBe('read')
    expect(inferAdminScope('learners?page=1', 'GET')).toBe('read')
    expect(inferAdminScope('learners/abc12345/grant', 'POST')).toBe('learners')
    expect(inferAdminScope('learners/abc12345', 'DELETE')).toBe('learners')
    expect(inferAdminScope('slips?tab=review', 'GET')).toBe('slips')
    expect(inferAdminScope('pass-slips?days=30', 'GET')).toBe('slips')
    expect(inferAdminScope('promptpay', 'GET')).toBe('slips')
    expect(inferAdminScope('kru-settings', 'PUT')).toBe('settings')
  })

  it('sanitizes and forwards X-Admin-Operator and sends inferred scoped token', async () => {
    const seen: { auth: string | null; op: string | null }[] = []
    const fetcher = (async (_url: string, init: RequestInit) => {
      const h = new Headers(init.headers)
      seen.push({ auth: h.get('authorization'), op: h.get('x-admin-operator') })
      return new Response(JSON.stringify({ counts: { all: 0 }, rows: [], page: 1, pages: 1 }), { status: 200 })
    }) as unknown as typeof fetch

    const scopedEnv = {
      SETTINGS_PUSH_URL: 'https://app.example/api/admin/kru-settings',
      SETTINGS_WRITE_TOKEN: 'legacy',
      ADMIN_READ_TOKEN: 'read-only',
      ADMIN_LEARNER_MUTATE_TOKEN: 'mutate-only',
    }
    await workerAdmin(scopedEnv, 'learners?page=1', isLearnerList, { operator: 'admin@beeready.ing\r\nX-Evil: 1' }, fetcher)
    await workerAdmin(scopedEnv, 'learners/abc12345/grant', isLearnerList, { method: 'POST', operator: 'x'.repeat(200) }, fetcher)
    expect(seen).toEqual([
      { auth: 'Bearer read-only', op: 'admin@beeready.ingX-Evil: 1' },
      { auth: 'Bearer mutate-only', op: 'x'.repeat(120) },
    ])
    expect(sanitizeAdminOperator('\r\n\t\x00')).toBeUndefined()
    expect(await getAdminWorkerEnv()).toBeTypeOf('object')
  })
})
