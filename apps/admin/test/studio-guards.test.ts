import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { EXPECT_VERSION_CONTEXT, REQUIRE_DRAFT_CONTEXT, lockQuestionForDelete, releaseQuestionLock } from '../src/collections/Questions'
import { importPacks } from '../src/lib/pack-import'
import { stemFromText } from '../src/studio/stem'
import { startLocalPayload, type LocalPayload } from './local-payload'

let local: LocalPayload

/** As the studio actions do: one context object per write, and the lock released afterwards. */
async function guarded<T>(context: Record<string, unknown>, write: (context: Record<string, unknown>) => Promise<T>) {
  try {
    return await write(context)
  } finally {
    await releaseQuestionLock(local.payload, context)
  }
}

/** An admin, created if this test runs alone (the first user always becomes an admin). */
async function anAdmin() {
  const { docs: [found] } = await local.payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, limit: 1, depth: 0 })
  return found ?? (await local.payload.create({ collection: 'users', data: { email: 'admin@example.test', password: 'test password', role: 'admin' } }))
}

beforeAll(async () => {
  local = await startLocalPayload('studio-guards')
  await importPacks(local.payload)
}, 120_000)

afterAll(async () => { await local?.dispose() })

describe('studio write guards on questions', () => {
  it('refuses a move made against an older revision, and a content save once the question left draft', async () => {
    const { payload } = local
    // The first user becomes an admin, so create the admin before the editor and reviewer.
    const admin = await payload.create({ collection: 'users', data: { email: 'admin@example.test', password: 'test password', role: 'admin' } })
    const editor = await payload.create({ collection: 'users', data: { email: 'editor@example.test', password: 'test password', role: 'editor' } })
    expect(editor.role).toBe('editor')
    const reviewer = await payload.create({ collection: 'users', data: { email: 'reviewer@example.test', password: 'test password', role: 'reviewer' } })
    const as = (user: typeof editor) => ({ user, overrideAccess: false as const })
    const { docs: [sample] } = await payload.find({ collection: 'questions', limit: 1, depth: 0 })

    const draft = await payload.create({
      collection: 'questions',
      data: {
        questionId: 'guard-1',
        stem: stemFromText('First version'),
        choices: [{ text: 'A', correct: true }, { text: 'B', correct: false }],
        explanation: 'Because.',
        difficulty: 'easy',
        exam: sample.exam,
        subject: sample.subject,
        topic: sample.topic,
        status: 'draft',
      } as never,
      ...as(editor),
    })
    const seen = draft.updatedAt

    // The writer saves a new version after the reviewer's screen was loaded.
    await new Promise((r) => setTimeout(r, 5))
    const sent = await guarded({ [EXPECT_VERSION_CONTEXT]: seen }, (context) => payload.update({ collection: 'questions', id: draft.id, data: { status: 'in-review' }, context, ...as(editor) }))
    expect(sent.status).toBe('in-review')

    // An approval based on the earlier revision is refused; one based on the current one works.
    await expect(
      guarded({ [EXPECT_VERSION_CONTEXT]: seen }, (context) => payload.update({ collection: 'questions', id: draft.id, data: { status: 'published' }, context, ...as(reviewer) })),
    ).rejects.toThrow(/changed after you opened it/)
    const ok = await guarded({ [EXPECT_VERSION_CONTEXT]: sent.updatedAt }, (context) => payload.update({ collection: 'questions', id: draft.id, data: { status: 'published' }, context, ...as(reviewer) }))
    expect(ok.status).toBe('published')

    // A studio content save on a question that is no longer a draft is refused, not silently ignored.
    await expect(
      guarded({ [REQUIRE_DRAFT_CONTEXT]: true, [EXPECT_VERSION_CONTEXT]: ok.updatedAt }, (context) => payload.update({ collection: 'questions', id: draft.id, data: { explanation: 'Changed' }, context, ...as(admin) })),
    ).rejects.toThrow(/no longer a draft/)
    expect((await payload.findByID({ collection: 'questions', id: draft.id })).explanation).toBe('Because.')
  })

  it('lets only one of two writes made against the same version through', async () => {
    const { payload } = local
    const editor = (await payload.find({ collection: 'users', where: { email: { equals: 'editor@example.test' } } })).docs[0]
    const as = { user: editor, overrideAccess: false as const }
    const { docs: [sample] } = await payload.find({ collection: 'questions', limit: 1, depth: 0, where: { questionId: { not_equals: 'guard-1' } } })
    const draft = await payload.create({
      collection: 'questions',
      data: { questionId: 'guard-2', stem: stemFromText('Race'), choices: [{ text: 'A', correct: true }, { text: 'B', correct: false }], explanation: 'E', difficulty: 'easy', exam: sample.exam, subject: sample.subject, topic: sample.topic, status: 'draft' } as never,
      ...as,
    })
    const results = await Promise.allSettled([
      guarded({ [REQUIRE_DRAFT_CONTEXT]: true, [EXPECT_VERSION_CONTEXT]: draft.updatedAt }, (context) => payload.update({ collection: 'questions', id: draft.id, data: { explanation: 'First' }, context, ...as })),
      guarded({ [EXPECT_VERSION_CONTEXT]: draft.updatedAt }, (context) => payload.update({ collection: 'questions', id: draft.id, data: { status: 'in-review' }, context, ...as })),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })

  it('leaves no lock behind and refuses a write while another holds the lock', async () => {
    const { payload } = local
    const drizzle = (payload.db as unknown as { drizzle: { all: (q: unknown) => Promise<unknown[]> } }).drizzle

    expect(await drizzle.all(sql`SELECT * FROM question_locks`)).toHaveLength(0)
    const editor = (await payload.find({ collection: 'users', where: { email: { equals: 'editor@example.test' } } })).docs[0]
    const { docs: [sample] } = await payload.find({ collection: 'questions', limit: 1, depth: 0, where: { questionId: { not_in: ['guard-1', 'guard-2'] } } })
    // A draft of its own, so this does not depend on which write won the race above.
    const q = await payload.create({
      collection: 'questions',
      data: { questionId: 'guard-3', stem: stemFromText('Held'), choices: [{ text: 'A', correct: true }, { text: 'B', correct: false }], explanation: 'E', difficulty: 'easy', exam: sample.exam, subject: sample.subject, topic: sample.topic, status: 'draft' } as never,
      user: editor,
      overrideAccess: false,
    })
    const held: Record<string, unknown> = {}
    // A write that has its lock but has not finished yet: hold the lock open by hand.
    await drizzle.all(sql`INSERT INTO question_locks (question_id, token, expires_at) VALUES (${q.id}, 'held', ${Date.now() + 10_000}) RETURNING token`)
    await expect(
      guarded({ [EXPECT_VERSION_CONTEXT]: q.updatedAt, [REQUIRE_DRAFT_CONTEXT]: true }, (context) =>
        payload.update({ collection: 'questions', id: q.id, data: { hint: 'x' }, context, user: editor, overrideAccess: false }),
      ),
    ).rejects.toThrow(/saving this question right now/)
    // The refused write did not change the version.
    expect((await payload.findByID({ collection: 'questions', id: q.id })).updatedAt).toBe(q.updatedAt)
    await drizzle.all(sql`DELETE FROM question_locks RETURNING question_id`)
    void held
  })
})

describe('account lock fences every change of an account', () => {
  it('refuses other writes while held, lets the holder write, and frees the account afterwards', async () => {
    const { lockAccount, unlockAccount } = await import('../src/lib/account-lock')
    const { payload } = local
    const admin = await anAdmin()
    const as = { user: admin, overrideAccess: false as const }
    const target = await payload.create({ collection: 'users', data: { email: 'target@example.test', password: 'test password', role: 'reviewer' } })

    const held: Record<string, unknown> = {}
    await lockAccount(payload, held, target.id)
    try {
      // Anyone else (/admin, REST, another studio action): no change, no delete, no second lock.
      await expect(payload.update({ collection: 'users', id: target.id, data: { email: 'other@example.test' }, ...as })).rejects.toThrow(/changing this account/)
      await expect(payload.delete({ collection: 'users', id: target.id, ...as })).rejects.toThrow(/changing this account/)
      await expect(lockAccount(payload, {}, target.id)).rejects.toThrow(/changing this account/)
      // The holder writes through its own lock.
      const changed = await payload.update({ collection: 'users', id: target.id, data: { role: 'editor' }, context: held, ...as })
      expect(changed.role).toBe('editor')
    } finally {
      await unlockAccount(payload, held, target.id)
    }

    // Released: an ordinary write takes and frees the lock by itself.
    const after = await payload.update({ collection: 'users', id: target.id, data: { name: 'Target' }, ...as })
    expect(after.name).toBe('Target')
    const drizzle = (payload.db as unknown as { drizzle: { all: (q: unknown) => Promise<unknown[]> } }).drizzle
    expect(await drizzle.all(sql`SELECT * FROM account_locks`)).toHaveLength(0)
    await payload.delete({ collection: 'users', id: target.id, ...as })
    expect(await drizzle.all(sql`SELECT * FROM account_locks`)).toHaveLength(0)
  })

  it('takes over a lock that has expired', async () => {
    const { lockAccount, unlockAccount } = await import('../src/lib/account-lock')
    const { payload } = local
    const user = await payload.create({ collection: 'users', data: { email: 'stale-lock@example.test', password: 'test password', role: 'editor' } })
    const drizzle = (payload.db as unknown as { drizzle: { all: (q: unknown) => Promise<unknown[]> } }).drizzle
    await drizzle.all(sql`INSERT INTO account_locks (user_id, token, expires_at) VALUES (${user.id}, 'old', ${Date.now() - 1}) RETURNING token`)
    const context: Record<string, unknown> = {}
    await lockAccount(payload, context, user.id)
    await unlockAccount(payload, context, user.id)
    expect(await drizzle.all(sql`SELECT * FROM account_locks`)).toHaveLength(0)
  })
})

describe('studio deletes target the record the page showed', () => {
  it('deletes nothing when the id now holds a different question', async () => {
    const { payload } = local
    const admin = await anAdmin()
    const { docs: [q] } = await payload.find({ collection: 'questions', limit: 1, depth: 0 })
    const as = { user: admin, overrideAccess: false as const }
    const stale = await payload.delete({ collection: 'questions', where: { and: [{ id: { equals: q.id } }, { questionId: { equals: 'not-this-one' } }] }, ...as })
    expect(stale.docs).toHaveLength(0)
    expect((await payload.findByID({ collection: 'questions', id: q.id, depth: 0 })).questionId).toBe(q.questionId)
  })
})

describe('a studio delete waits for the question lock', () => {
  it('refuses to lock a question while a save holds its lock', async () => {
    const { docs: [q] } = await local.payload.find({ collection: 'questions', limit: 1, depth: 0 })
    const held: Record<string, unknown> = {}
    await lockQuestionForDelete(local.payload, held, q.id)
    try {
      await expect(lockQuestionForDelete(local.payload, {}, q.id)).rejects.toThrow(/saving this question/)
    } finally {
      await releaseQuestionLock(local.payload, held)
    }
    const again: Record<string, unknown> = {}
    await lockQuestionForDelete(local.payload, again, q.id)
    await releaseQuestionLock(local.payload, again)
  })
})
