import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { EXPECT_VERSION_CONTEXT, REQUIRE_DRAFT_CONTEXT, lockQuestionForDelete, releaseQuestionLock } from '../src/collections/Questions'
import { importPacks } from '../src/lib/pack-import'
import { stemFromText } from '../src/studio/stem'
import { startLocalPayload, type LocalPayload } from './local-payload'

let local: LocalPayload
let actingUser: { id: number; email: string; role: 'admin' | 'editor' | 'reviewer'; createdAt: string } | null = null
const revalidated: Array<[string, string?]> = []

vi.mock('next/cache.js', () => ({
  revalidatePath: (path: string, type?: string) => {
    revalidated.push(type ? [path, type] : [path])
  },
}))

vi.mock('@/studio/server', () => ({
  as: (staff: { user: unknown }) => ({ user: staff.user, overrideAccess: false as const }),
  currentStaff: async () => {
    if (!actingUser) return null
    return { payload: local.payload, user: actingUser as never, role: actingUser.role }
  },
  act: async <T,>(fn: (staff: { payload: typeof local.payload; user: never; role: 'admin' | 'editor' | 'reviewer' }) => Promise<T>, ...roles: string[]) => {
    if (!actingUser) return { ok: false, error: 'หมดเวลาเข้าระบบแล้ว เข้าสู่ระบบอีกครั้ง' }
    if (roles.length && !roles.includes(actingUser.role)) return { ok: false, error: 'forbidden' }
    try {
      return { ok: true, data: await fn({ payload: local.payload, user: actingUser as never, role: actingUser.role }) }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  },
}))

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

    expect(await drizzle.all(sql`SELECT * FROM write_locks WHERE collection = 'questions'`)).toHaveLength(0)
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
    await drizzle.all(sql`INSERT INTO write_locks (collection, doc_id, token, expires_at) VALUES ('questions', ${q.id}, 'held', ${Date.now() + 10_000}) RETURNING token`)
    await expect(
      guarded({ [EXPECT_VERSION_CONTEXT]: q.updatedAt, [REQUIRE_DRAFT_CONTEXT]: true }, (context) =>
        payload.update({ collection: 'questions', id: q.id, data: { hint: 'x' }, context, user: editor, overrideAccess: false }),
      ),
    ).rejects.toThrow(/saving this question right now/)
    // The refused write did not change the version.
    expect((await payload.findByID({ collection: 'questions', id: q.id })).updatedAt).toBe(q.updatedAt)
    await drizzle.all(sql`DELETE FROM write_locks WHERE collection = 'questions' RETURNING doc_id`)
    void held
  })
})

describe('write locks fence every change of an account or image', () => {
  const drizzle = () => (local.payload.db as unknown as { drizzle: { all: (q: unknown) => Promise<unknown[]> } }).drizzle

  it('refuses other writes while held, lets the holder write, and frees the account afterwards', async () => {
    const { lockRecord, unlockRecord } = await import('../src/lib/record-lock')
    const { payload } = local
    const admin = await anAdmin()
    const as = { user: admin, overrideAccess: false as const }
    const target = await payload.create({ collection: 'users', data: { email: 'target@example.test', password: 'test password', role: 'reviewer' } })

    const held: Record<string, unknown> = {}
    await lockRecord(payload, held, 'users', target.id)
    try {
      // Anyone else (/admin, REST, another studio action): no change, no delete, no second lock.
      await expect(payload.update({ collection: 'users', id: target.id, data: { email: 'other@example.test' }, ...as })).rejects.toThrow(/changing this account/)
      await expect(payload.delete({ collection: 'users', id: target.id, ...as })).rejects.toThrow(/changing this account/)
      await expect(lockRecord(payload, {}, 'users', target.id)).rejects.toThrow(/changing this account/)
      // The holder writes through its own lock.
      const changed = await payload.update({ collection: 'users', id: target.id, data: { role: 'editor' }, context: held, ...as })
      expect(changed.role).toBe('editor')
    } finally {
      await unlockRecord(payload, held, 'users', target.id)
    }

    // Released: an ordinary write takes and frees the lock by itself.
    const after = await payload.update({ collection: 'users', id: target.id, data: { name: 'Target' }, ...as })
    expect(after.name).toBe('Target')
    expect(await drizzle().all(sql`SELECT * FROM write_locks`)).toHaveLength(0)
    await payload.delete({ collection: 'users', id: target.id, ...as })
    expect(await drizzle().all(sql`SELECT * FROM write_locks`)).toHaveLength(0)
  })

  it('refuses a write whose own lock expired instead of taking a new one, and takes over an expired lock', async () => {
    const { lockRecord, unlockRecord } = await import('../src/lib/record-lock')
    const { payload } = local
    const user = await payload.create({ collection: 'users', data: { email: 'stale-lock@example.test', password: 'test password', role: 'editor' } })
    const held: Record<string, unknown> = {}
    await lockRecord(payload, held, 'users', user.id)
    await drizzle().all(sql`UPDATE write_locks SET expires_at = ${Date.now() - 1} RETURNING doc_id`)
    await expect(payload.update({ collection: 'users', id: user.id, data: { name: 'Late' }, context: held, overrideAccess: true })).rejects.toThrow(/took too long/)
    expect((await payload.findByID({ collection: 'users', id: user.id })).name).toBeFalsy()

    const fresh: Record<string, unknown> = {}
    await lockRecord(payload, fresh, 'users', user.id)
    await unlockRecord(payload, fresh, 'users', user.id)
    await unlockRecord(payload, held, 'users', user.id)
    expect(await drizzle().all(sql`SELECT * FROM write_locks`)).toHaveLength(0)
  })

  it('rejects bulk updates and deletes on users and releases locks on failed single-id updates', async () => {
    const { payload } = local
    const admin = await anAdmin()
    const user = await payload.create({ collection: 'users', data: { email: 'bulk@example.test', password: 'test password', role: 'editor' } })
    await expect(
      payload.update({ collection: 'users', where: { id: { equals: user.id } }, data: { email: 'not-an-email' }, user: admin, overrideAccess: false }),
    ).rejects.toThrow(/Bulk updates and deletes on users are not allowed/)
    await expect(
      payload.delete({ collection: 'users', where: { id: { equals: user.id } }, user: admin, overrideAccess: false }),
    ).rejects.toThrow(/Bulk updates and deletes on users are not allowed/)
    await expect(
      payload.update({ collection: 'users', id: user.id, data: { email: 'not-an-email' }, user: admin, overrideAccess: false }),
    ).rejects.toThrow()
    expect(await drizzle().all(sql`SELECT * FROM write_locks`)).toHaveLength(0)
    expect((await payload.update({ collection: 'users', id: user.id, data: { name: 'Fixed' }, overrideAccess: true })).name).toBe('Fixed')
  })

  it('checks a password without signing in, and counts a wrong one towards the lockout', async () => {
    const { provePassword } = await import('../src/lib/password-proof')
    const { payload } = local
    const user = await payload.create({ collection: 'users', data: { email: 'proof@example.test', password: 'right password', role: 'editor' } })
    expect(await provePassword(payload, user.id, 'right password')).toBe('ok')
    expect(await provePassword(payload, user.id, 'wrong password')).toBe('wrong')
    const after = (await payload.findByID({ collection: 'users', id: user.id, showHiddenFields: true })) as unknown as { loginAttempts?: number; sessions?: unknown[] }
    expect(after.loginAttempts).toBe(1)
    expect(after.sessions ?? []).toHaveLength(0)
  })

  it('fences image changes and deletes the same way', async () => {
    const { lockRecord, unlockRecord } = await import('../src/lib/record-lock')
    const { payload } = local
    const admin = await anAdmin()
    const as = { user: admin, overrideAccess: false as const }
    // 1x1 PNG
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    const image = await payload.create({ collection: 'media', data: { alt: 'Dot' }, file: { data: png, mimetype: 'image/png', name: 'dot.png', size: png.length }, ...as })
    const held: Record<string, unknown> = {}
    await lockRecord(payload, held, 'media', image.id)
    try {
      await expect(payload.update({ collection: 'media', id: image.id, data: { alt: 'Other' }, ...as })).rejects.toThrow(/changing this image/)
      await expect(payload.delete({ collection: 'media', id: image.id, ...as })).rejects.toThrow(/changing this image/)
      expect((await payload.update({ collection: 'media', id: image.id, data: { alt: 'Mine' }, context: held, ...as })).alt).toBe('Mine')
    } finally {
      await unlockRecord(payload, held, 'media', image.id)
    }
    await payload.delete({ collection: 'media', id: image.id, ...as })
    expect(await drizzle().all(sql`SELECT * FROM write_locks`)).toHaveLength(0)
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

describe('studio content action four-eyes guards', () => {
  const validLesson = (id: string, title = 'หัวข้อ') => ({
    id,
    version: 1,
    title,
    subtitle: 'sub',
    sections: [{ id: 's1', title: 'S1', blocks: [{ type: 'paragraph', text: 'text' }] }],
    quiz: ['q1', 'q2', 'q3', 'q4', 'q5'],
  })

  it('blocks direct publish on create and rejects edits on published lessons until unpublished', async () => {
    const { saveLesson } = await import('../src/studio/actions/content')
    const admin = await anAdmin()
    const editor = (await local.payload.find({ collection: 'users', where: { email: { equals: 'editor@example.test' } } })).docs[0]
    const reviewer = (await local.payload.find({ collection: 'users', where: { email: { equals: 'reviewer@example.test' } } })).docs[0]

    actingUser = { id: admin.id, email: admin.email, role: 'admin', createdAt: admin.createdAt }
    const directPub = await saveLesson({ id: null, version: null, lessonId: 'guard-lesson-direct', status: 'published', doc: validLesson('guard-lesson-direct') })
    expect(directPub.ok).toBe(false)
    expect(directPub.error).toMatch(/ฉบับร่าง/)

    actingUser = { id: editor.id, email: editor.email, role: 'editor', createdAt: editor.createdAt }
    const draft = await saveLesson({ id: null, version: null, lessonId: 'guard-lesson-1', status: 'draft', doc: validLesson('guard-lesson-1') })
    expect(draft.ok).toBe(true)

    actingUser = { id: reviewer.id, email: reviewer.email, role: 'reviewer', createdAt: reviewer.createdAt }
    const pub = await saveLesson({ id: draft.data!.id, version: draft.data!.version, lessonId: 'guard-lesson-1', status: 'published', doc: validLesson('guard-lesson-1') })
    expect(pub.ok).toBe(true)

    actingUser = { id: admin.id, email: admin.email, role: 'admin', createdAt: admin.createdAt }
    const editPub = await saveLesson({ id: draft.data!.id, version: pub.data!.version, lessonId: 'guard-lesson-1', status: 'published', doc: validLesson('guard-lesson-1', 'แก้ทับ') })
    expect(editPub.ok).toBe(false)
    expect(editPub.error).toMatch(/เลิกเผยแพร่ก่อน/)

    const unpub = await saveLesson({ id: draft.data!.id, version: pub.data!.version, lessonId: 'guard-lesson-1', status: 'draft', doc: validLesson('guard-lesson-1') })
    expect(unpub.ok).toBe(true)
    const edited = await saveLesson({ id: draft.data!.id, version: unpub.data!.version, lessonId: 'guard-lesson-1', status: 'draft', doc: validLesson('guard-lesson-1', 'แก้หลังเลิกเผยแพร่') })
    expect(edited.ok).toBe(true)
  })

  it('blocks direct publish on create and rejects edits on published sets until unpublished', async () => {
    const { saveSet } = await import('../src/studio/actions/content')
    const admin = await anAdmin()
    const editor = (await local.payload.find({ collection: 'users', where: { email: { equals: 'editor@example.test' } } })).docs[0]
    const reviewer = (await local.payload.find({ collection: 'users', where: { email: { equals: 'reviewer@example.test' } } })).docs[0]
    const pubQs = (await local.payload.find({ collection: 'questions', where: { status: { equals: 'published' } }, limit: 2, depth: 0, overrideAccess: true })).docs.map((q) => q.questionId)
    expect(pubQs).toHaveLength(2)

    actingUser = { id: admin.id, email: admin.email, role: 'admin', createdAt: admin.createdAt }
    const directPub = await saveSet({ id: null, version: null, setId: 'guard-set-direct', title: 'Direct', status: 'published', questionIds: [pubQs[0]] })
    expect(directPub.ok).toBe(false)
    expect(directPub.error).toMatch(/ฉบับร่าง/)

    actingUser = { id: editor.id, email: editor.email, role: 'editor', createdAt: editor.createdAt }
    const draft = await saveSet({ id: null, version: null, setId: 'guard-set-1', title: 'Orig', status: 'draft', questionIds: [pubQs[0]] })
    expect(draft.ok).toBe(true)

    actingUser = { id: reviewer.id, email: reviewer.email, role: 'reviewer', createdAt: reviewer.createdAt }
    const pub = await saveSet({ id: draft.data!.id, version: draft.data!.version, setId: 'guard-set-1', title: 'Orig', status: 'published', questionIds: [pubQs[0]] })
    expect(pub.ok).toBe(true)

    actingUser = { id: admin.id, email: admin.email, role: 'admin', createdAt: admin.createdAt }
    const editTitle = await saveSet({ id: draft.data!.id, version: pub.data!.version, setId: 'guard-set-1', title: 'Changed', status: 'published', questionIds: [pubQs[0]] })
    expect(editTitle.ok).toBe(false)
    expect(editTitle.error).toMatch(/เลิกเผยแพร่ก่อน/)
    const editQs = await saveSet({ id: draft.data!.id, version: pub.data!.version, setId: 'guard-set-1', title: 'Orig', status: 'published', questionIds: [pubQs[1]] })
    expect(editQs.ok).toBe(false)
    expect(editQs.error).toMatch(/เลิกเผยแพร่ก่อน/)

    const unpub = await saveSet({ id: draft.data!.id, version: pub.data!.version, setId: 'guard-set-1', title: 'Orig', status: 'draft', questionIds: [pubQs[0]] })
    expect(unpub.ok).toBe(true)
    const edited = await saveSet({ id: draft.data!.id, version: unpub.data!.version, setId: 'guard-set-1', title: 'Updated', status: 'draft', questionIds: [pubQs[1]] })
    expect(edited.ok).toBe(true)
  })
})

describe('staff action lock ordering and question revalidatePath narrowing', () => {
  const drizzle = () => (local.payload.db as unknown as { drizzle: { all: (q: unknown) => Promise<unknown[]> } }).drizzle

  it('acquires (users, 0) before (users, id) for demotions and deletions', async () => {
    const { lockRecord, unlockRecord } = await import('../src/lib/record-lock')
    const { removeStaff, setStaffRole } = await import('../src/studio/actions/staff')
    const admin = await anAdmin()
    const extraAdmin = await local.payload.create({ collection: 'users', data: { email: 'extra-admin@example.test', password: 'test password', role: 'admin' } })
    actingUser = { id: admin.id, email: admin.email, role: 'admin', createdAt: admin.createdAt }

    // Hold sentinel (users, 0) — both demote and remove must fail immediately without holding (users, id).
    const sentinel: Record<string, unknown> = {}
    await lockRecord(local.payload, sentinel, 'users', 0)
    try {
      const demoteBlocked = await setStaffRole(extraAdmin.id, extraAdmin.email, extraAdmin.createdAt, 'editor')
      expect(demoteBlocked.ok).toBe(false)
      expect(demoteBlocked.error).toMatch(/changing this account/)
      const removeBlocked = await removeStaff(extraAdmin.id, extraAdmin.email, extraAdmin.createdAt)
      expect(removeBlocked.ok).toBe(false)
      expect(removeBlocked.error).toMatch(/changing this account/)
      expect(await drizzle().all(sql`SELECT doc_id FROM write_locks`)).toHaveLength(1)
    } finally {
      await unlockRecord(local.payload, sentinel, 'users', 0)
    }

    const demoted = await setStaffRole(extraAdmin.id, extraAdmin.email, extraAdmin.createdAt, 'editor')
    expect(demoted.ok).toBe(true)
    const removed = await removeStaff(extraAdmin.id, extraAdmin.email, extraAdmin.createdAt)
    expect(removed.ok).toBe(true)
    expect(await drizzle().all(sql`SELECT * FROM write_locks`)).toHaveLength(0)
  })

  it('revalidates only targeted paths on saveQuestion, moveQuestion, and deleteQuestion', async () => {
    const { deleteQuestion, moveQuestion, saveQuestion } = await import('../src/studio/actions/questions')
    const admin = await anAdmin()
    const { docs: [sample] } = await local.payload.find({ collection: 'questions', limit: 1, depth: 0 })
    const rel = (v: unknown) => (v && typeof v === 'object' ? (v as { id: number }).id : (v as number))
    actingUser = { id: admin.id, email: admin.email, role: 'admin', createdAt: admin.createdAt }

    revalidated.length = 0
    const saved = await saveQuestion(
      null,
      {
        questionId: 'reval-1',
        stem: 'Q',
        passage: '',
        table: '',
        choices: [{ text: 'A', correct: true }, { text: 'B', correct: false }],
        explanation: 'Because.',
        hint: '',
        difficulty: 'easy',
        exam: rel(sample.exam),
        subject: rel(sample.subject),
        topic: rel(sample.topic),
        mock: '',
        tags: '',
        sample: true,
      },
      [],
      null,
    )
    expect(saved.ok).toBe(true)
    expect(revalidated.some(([, type]) => type === 'layout')).toBe(false)
    expect(revalidated).toEqual([['/'], ['/questions'], ['/review'], [`/questions/${saved.data!.id}`]])

    revalidated.length = 0
    const moved = await moveQuestion(saved.data!.id, 'in-review', saved.data!.version)
    expect(moved.ok).toBe(true)
    expect(revalidated).toEqual([['/'], ['/questions'], ['/review'], [`/questions/${saved.data!.id}`]])

    revalidated.length = 0
    const deleted = await deleteQuestion(saved.data!.id, 'reval-1', moved.data!.version)
    expect(deleted.ok).toBe(true)
    expect(revalidated).toEqual([['/'], ['/questions'], ['/review'], [`/questions/${saved.data!.id}`]])
  })
})
