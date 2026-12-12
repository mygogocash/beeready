/**
 * Helpers for tests that run Payload on a temporary local D1: a Wrangler config with only a local
 * binding, persisted in a temp dir, built by the real migrations. Nothing here can reach Cloudflare.
 */
import crypto from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { sqliteD1Adapter } from '@payloadcms/db-d1-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { type Migration, type Payload, type SanitizedConfig, buildConfig, getPayload } from 'payload'
import { getPlatformProxy } from 'wrangler'

import { WORKERS_MAX_PBKDF2_ITERATIONS, auth } from '../src/auth'
import { collections } from '../src/collections'
import { migrations } from '../src/migrations'

export type LocalPayload = { config: Promise<SanitizedConfig>; payload: Payload; d1: D1Database; dispose: () => Promise<void> }

export async function startLocalPayload(name: string): Promise<LocalPayload> {
  const dir = mkdtempSync(join(tmpdir(), `beeready-admin-${name}-`))
  writeFileSync(
    join(dir, 'wrangler.json'),
    JSON.stringify({ name: `beeready-admin-${name}-test`, compatibility_date: '2026-12-01', d1_databases: [{ binding: 'D1', database_name: name, database_id: name }] }),
  )
  const proxy = await getPlatformProxy<{ D1: D1Database }>({ configPath: join(dir, 'wrangler.json'), persist: { path: join(dir, 'state') }, remoteBindings: false })
  const config = buildConfig({
    admin: { user: 'users' },
    auth,
    collections,
    editor: lexicalEditor(),
    secret: `${name}-test-secret-not-used-anywhere-else`,
    db: sqliteD1Adapter({ binding: proxy.env.D1, push: false }),
    telemetry: false,
  })
  const payload = await getPayload({ config })
  await payload.db.migrate({ migrations: migrations as unknown as Migration[] })
  return {
    config,
    payload,
    d1: proxy.env.D1,
    dispose: async () => {
      await payload.destroy()
      await proxy.dispose()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

/**
 * Makes Node's PBKDF2 behave like the deployed Workers runtime, which refuses more than 100,000
 * iterations. Local workerd (`wrangler dev`) and Node accept any count, which is how Payload's
 * 600,000 default got through every local check and failed only once deployed. Returns `restore`.
 */
export function emulateWorkersPbkdf2Limit() {
  const original = crypto.pbkdf2
  const limited = ((password, salt, iterations, keylen, digest, callback) => {
    if (iterations > WORKERS_MAX_PBKDF2_ITERATIONS) {
      const error = new Error(`Pbkdf2 failed: iteration counts above ${WORKERS_MAX_PBKDF2_ITERATIONS} are not supported (requested ${iterations}).`)
      error.name = 'NotSupportedError'
      queueMicrotask(() => callback(error, Buffer.alloc(0)))
      return
    }
    original(password, salt, iterations, keylen, digest, callback)
  }) as typeof crypto.pbkdf2
  crypto.pbkdf2 = limited
  return () => {
    crypto.pbkdf2 = original
  }
}
