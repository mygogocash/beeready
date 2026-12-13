import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import { APIError, type Payload, type RequestContext } from 'payload'

/**
 * D1 has no transactions, so an account write is fenced by a short lock on the account (table
 * account_locks, one row per user id). A studio action takes it, checks the account (id, email,
 * creation time) with the lock held, writes by id with the lock's token in `context`, then releases
 * it. Every other change or delete of a user (studio, /admin or REST) takes the same lock in the
 * Users hooks, so no account can be removed, replaced or given a new email between a studio
 * action's check and its write. An abandoned lock (a crashed request) expires after LOCK_MS.
 */
const LOCK_MS = 15_000
const BUSY = 'Someone else is changing this account right now. Try again in a moment.'

type Drizzle = { all: (query: unknown) => Promise<Record<string, unknown>[]>; run: (query: unknown) => Promise<unknown> }
const drizzleOf = (payload: Payload) => (payload.db as unknown as { drizzle: Drizzle }).drizzle

/** Context key of the lock held on one account (several can be held during a bulk write). */
const keyOf = (id: number) => `accountLock:${id}`
/** Marks a lock the Users hooks took themselves (released by the after hooks), not one a caller holds. */
const HOOK_TAKEN = 'accountLocksByHook'

type Held = { token: string }

/** Takes the account's lock, or throws BUSY while another write holds it. The token goes in `context`. */
export async function lockAccount(payload: Payload, context: RequestContext, id: number) {
  const token = crypto.randomUUID()
  const now = Date.now()
  const got = await drizzleOf(payload).all(
    sql`INSERT INTO \`account_locks\` (\`user_id\`, \`token\`, \`expires_at\`) VALUES (${id}, ${token}, ${now + LOCK_MS})
        ON CONFLICT(\`user_id\`) DO UPDATE SET \`token\` = excluded.\`token\`, \`expires_at\` = excluded.\`expires_at\`
        WHERE \`account_locks\`.\`expires_at\` < ${now} RETURNING \`token\``,
  )
  if (got.length !== 1) throw new APIError(BUSY, 409, null, true)
  context[keyOf(id)] = { token } satisfies Held
}

/** True while this request holds the account's lock and it has not expired or been taken over. */
async function holds(payload: Payload, context: RequestContext, id: number) {
  const held = context[keyOf(id)] as Held | undefined
  if (!held) return false
  const rows = await drizzleOf(payload).all(
    sql`SELECT 1 AS \`ok\` FROM \`account_locks\` WHERE \`user_id\` = ${id} AND \`token\` = ${held.token} AND \`expires_at\` >= ${Date.now()}`,
  )
  if (rows.length === 1) return true
  delete context[keyOf(id)]
  return false
}

/**
 * Releases the account's lock if this request holds it. Never throws: the write's own result
 * stands, and a lock that could not be deleted expires after LOCK_MS.
 */
export async function unlockAccount(payload: Payload, context: RequestContext, id: number) {
  const held = context[keyOf(id)] as Held | undefined
  if (!held) return
  delete context[keyOf(id)]
  try {
    await drizzleOf(payload).run(sql`DELETE FROM \`account_locks\` WHERE \`user_id\` = ${id} AND \`token\` = ${held.token}`)
  } catch (error) {
    payload.logger.warn({ err: error, userId: id }, 'Could not release the account lock; it expires on its own')
  }
}

/**
 * Users before-hooks: a write that already holds the account's lock goes ahead; any other write
 * takes the lock for itself (or is refused BUSY) and the after-hooks release it.
 */
export async function fenceAccountWrite(payload: Payload, context: RequestContext, id: number) {
  if (await holds(payload, context, id)) return
  await lockAccount(payload, context, id)
  const mine = (context[HOOK_TAKEN] as number[] | undefined) ?? []
  context[HOOK_TAKEN] = [...mine, id]
}

/** Users after-hooks: releases a lock that fenceAccountWrite took (not one a caller holds). */
export async function releaseFencedWrite(payload: Payload, context: RequestContext, id?: number) {
  const mine = (context[HOOK_TAKEN] as number[] | undefined) ?? []
  const done = id === undefined ? mine : mine.filter((m) => m === id)
  context[HOOK_TAKEN] = mine.filter((m) => !done.includes(m))
  for (const m of done) await unlockAccount(payload, context, m)
}
