/**
 * The first-user flow end to end through Payload's REST handler — the same handler the deployed
 * admin runs for POST /api/users/first-register — on a temporary local D1 built by the real
 * migrations (see local-payload.ts). Password hashing is held to the Workers PBKDF2 limit, because
 * that limit is what broke the deployed form: Payload's default of 600,000 iterations made every
 * password write fail with "Something went wrong." and no user was stored.
 */
import { type Payload, handleEndpoints } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { auth } from '../src/auth'
import type { User } from '../src/payload-types'
import { type LocalPayload, emulateWorkersPbkdf2Limit, startLocalPayload } from './local-payload'

let local: LocalPayload
let restorePbkdf2: () => void
let payload: Payload

const EMAIL = 'first-admin@example.test'
const PASSWORD = 'correct horse battery staple'

function api(method: 'GET' | 'POST', path: string, init: { body?: unknown; headers?: Record<string, string> } = {}) {
  const headers = new Headers(init.headers)
  if (init.body !== undefined) headers.set('Content-Type', 'application/json')
  const request = new Request(`http://localhost:3001/api${path}`, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) })
  return handleEndpoints({ config: local.config, request })
}
const firstRegister = (body: Record<string, unknown>) => api('POST', '/users/first-register', { body })
const initialized = async () => ((await (await api('GET', '/users/init')).json()) as { initialized: boolean }).initialized
const users = async () =>
  (await payload.find({ collection: 'users', showHiddenFields: true, depth: 0 })).docs as (User & { hash?: string })[]

beforeAll(async () => {
  restorePbkdf2 = emulateWorkersPbkdf2Limit()
  local = await startLocalPayload('first-user')
  payload = local.payload
}, 120_000)

afterAll(async () => {
  await local?.dispose()
  restorePbkdf2?.()
})

describe('first user on the Workers runtime', () => {
  it("fails as the deployed admin did when hashing uses Payload's default 600,000 iterations", async () => {
    const config = payload.config.auth
    config.passwordHashIterations = 600_000
    try {
      const res = await firstRegister({ email: EMAIL, password: PASSWORD, 'confirm-password': PASSWORD })
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ errors: [{ message: 'Something went wrong.' }] })
    } finally {
      config.passwordHashIterations = auth.passwordHashIterations
    }
    expect(await initialized()).toBe(false)
    expect(await users()).toEqual([])
  })

  it('uses the iteration count the Workers runtime accepts', () => {
    expect(payload.config.auth.passwordHashIterations).toBe(100_000)
  })

  it('creates the first user as an admin and signs them in', async () => {
    expect(await initialized()).toBe(false)
    // The form never shows the role field on first run; a request that sends one is still made admin.
    const res = await firstRegister({ email: EMAIL, password: PASSWORD, 'confirm-password': PASSWORD, name: 'First Admin', role: 'editor' })
    const body = (await res.json()) as { token?: string; user?: User }
    expect(res.status, JSON.stringify(body)).toBe(200)
    expect(body.user).toMatchObject({ email: EMAIL, name: 'First Admin', role: 'admin' })
    // Token is removed from JSON responses (removeTokenFromResponses: true); only the httpOnly cookie is set.
    expect(body.token).toBeUndefined()

    // Signed in: the cookie the admin panel keeps resolves to the new admin.
    const cookie = res.headers.get('set-cookie') ?? ''
    expect(cookie).toMatch(/^payload-token=[^;]+;/)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Strict/i)
    const me = (await (await api('GET', '/users/me', { headers: { Cookie: cookie.split(';')[0] } })).json()) as { user?: User | null }
    expect(me.user).toMatchObject({ id: body.user!.id, email: EMAIL, role: 'admin' })

    const stored = await users()
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ email: EMAIL, role: 'admin' })
    expect(stored[0].hash).toMatch(/^pbkdf2-sha256-100k-v1:/)
    expect(await initialized()).toBe(true)
  })

  it('lets the new admin sign in again with the same password', async () => {
    const res = await api('POST', '/users/login', { body: { email: EMAIL, password: PASSWORD } })
    const body = (await res.json()) as { token?: string; user?: User }
    expect(res.status, JSON.stringify(body)).toBe(200)
    expect(body.user?.role).toBe('admin')
    expect(body.token).toBeUndefined()
    expect(res.headers.get('set-cookie') ?? '').toMatch(/^payload-token=[^;]+;/)
  })

  it('refuses a second first-register without taking the sentinel lock', async () => {
    const { lockRecord, unlockRecord } = await import('../src/lib/record-lock')
    const held: Record<string, unknown> = {}
    await lockRecord(payload, held, 'users', 0)
    try {
      const res = await firstRegister({ email: 'second@example.test', password: PASSWORD, 'confirm-password': PASSWORD })
      expect(res.status).toBe(403)
      expect((await users()).map((u) => u.email)).toEqual([EMAIL])
    } finally {
      await unlockRecord(payload, held, 'users', 0)
    }
  })
})
