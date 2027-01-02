import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import { APIError, type Payload, type RequestContext } from 'payload'

/**
 * D1 has no transactions, so a write to a staff account or a media item is fenced by a short lock
 * on that record (table write_locks, one row per collection and id). A studio action takes it,
 * checks the record (id plus fields that never change, such as creation time) with the lock held,
 * writes by id with the lock's token in `context`, then releases it. Every other change or delete
 * of the record (studio, /admin or REST) takes the same lock in the collection's hooks, so the
 * record cannot be removed or replaced between the action's check and its write. A lock that is
 * abandoned (a crashed request) expires after LOCK_MS; a write whose own lock expired is refused,
 * never carried on under a fresh lock.
 */
const LOCK_MS = 15_000

export type LockedCollection = 'users' | 'media' | 'lessons' | 'practice-sets' | 'kru-settings' | 'questions'

const BUSY: Record<LockedCollection, string> = {
  users: 'Someone else is changing this account right now. Try again in a moment.',
  media: 'Someone else is changing this image right now. Try again in a moment.',
  lessons: 'Someone else is changing this lesson right now. Try again in a moment.',
  'practice-sets': 'Someone else is changing this practice set right now. Try again in a moment.',
  'kru-settings': 'Someone else is changing this setting right now. Try again in a moment.',
  questions: 'Someone else is saving this question right now. Try again in a moment.',
}
const EXPIRED = 'This change took too long and was stopped, so nothing was saved. Reload the page and try again.'

type Drizzle = { all: (query: unknown) => Promise<Record<string, unknown>[]>; run: (query: unknown) => Promise<unknown> }
const drizzleOf = (payload: Payload) => (payload.db as unknown as { drizzle: Drizzle }).drizzle

/** Context key of a lock this request holds (several can be held during a bulk write). */
const keyOf = (collection: LockedCollection, id: number) => `writeLock:${collection}:${id}`
/** Locks the collection hooks took themselves (released by the after hooks), not ones a caller holds. */
const HOOK_TAKEN = 'writeLocksByHook'

type Held = { token: string }
type Taken = { collection: LockedCollection; id: number }

/** Takes the record's lock, or throws BUSY while another write holds it. The token goes in `context`. */
export async function lockRecord(payload: Payload, context: RequestContext, collection: LockedCollection, id: number) {
  const token = crypto.randomUUID()
  const now = Date.now()
  const got = await drizzleOf(payload).all(
    sql`INSERT INTO \`write_locks\` (\`collection\`, \`doc_id\`, \`token\`, \`expires_at\`) VALUES (${collection}, ${id}, ${token}, ${now + LOCK_MS})
        ON CONFLICT(\`collection\`, \`doc_id\`) DO UPDATE SET \`token\` = excluded.\`token\`, \`expires_at\` = excluded.\`expires_at\`
        WHERE \`write_locks\`.\`expires_at\` < ${now} RETURNING \`token\``,
  )
  if (got.length !== 1) throw new APIError(BUSY[collection], 409, null, true)
  context[keyOf(collection, id)] = { token } satisfies Held
}

/**
 * Releases the record's lock if this request holds it. Never throws: the write's own result
 * stands, and a lock that could not be deleted expires after LOCK_MS.
 */
export async function unlockRecord(payload: Payload, context: RequestContext, collection: LockedCollection, id: number) {
  const held = context[keyOf(collection, id)] as Held | undefined
  if (!held) return
  delete context[keyOf(collection, id)]
  try {
    await drizzleOf(payload).run(sql`DELETE FROM \`write_locks\` WHERE \`collection\` = ${collection} AND \`doc_id\` = ${id} AND \`token\` = ${held.token}`)
  } catch (error) {
    payload.logger.warn({ err: error, collection, id }, 'Could not release the write lock; it expires on its own')
  }
}

/**
 * Collection before-hooks. A write that holds the record's lock goes ahead while the lock is still
 * its own; once it has expired (or been taken over) the write is refused, because the record may
 * have been replaced since the caller checked it. A write that holds no lock takes one for itself
 * (or is refused BUSY), and the after-hooks release it.
 */
export async function fenceWrite(payload: Payload, context: RequestContext, collection: LockedCollection, id: number) {
  const held = context[keyOf(collection, id)] as Held | undefined
  if (held) {
    const rows = await drizzleOf(payload).all(
      sql`SELECT 1 AS \`ok\` FROM \`write_locks\` WHERE \`collection\` = ${collection} AND \`doc_id\` = ${id} AND \`token\` = ${held.token} AND \`expires_at\` >= ${Date.now()}`,
    )
    if (rows.length !== 1) throw new APIError(EXPIRED, 409, null, true)
    return
  }
  await lockRecord(payload, context, collection, id)
  context[HOOK_TAKEN] = [...((context[HOOK_TAKEN] as Taken[] | undefined) ?? []), { collection, id }]
}

/** Collection after-hooks: releases locks that fenceWrite took (never one a caller holds). Without an id: all of them. */
export async function releaseFenced(payload: Payload, context: RequestContext, collection: LockedCollection, id?: number) {
  const mine = (context[HOOK_TAKEN] as Taken[] | undefined) ?? []
  const done = mine.filter((t) => t.collection === collection && (id === undefined || t.id === id))
  context[HOOK_TAKEN] = mine.filter((t) => !done.includes(t))
  for (const t of done) await unlockRecord(payload, context, t.collection, t.id)
}

/**
 * Runs `write` on a record with its lock held: `check` reads the record under the lock and throws
 * if it is not the one the page showed. `write` gets the context to pass to Payload (it carries the
 * lock's token, so the collection hooks let this write through).
 */
export async function withRecordLock<T>(
  payload: Payload,
  collection: LockedCollection,
  id: number,
  check: () => Promise<T>,
  write: (context: RequestContext, record: T) => Promise<void>,
) {
  const context: RequestContext = {}
  await lockRecord(payload, context, collection, id)
  try {
    await write(context, await check())
  } finally {
    await unlockRecord(payload, context, collection, id)
  }
}
