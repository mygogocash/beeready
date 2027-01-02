/**
 * Roles and the question workflow, through Payload's local API with overrideAccess: false and one
 * user per role. The database is a temporary local D1 built by the real migrations (see
 * local-payload.ts): nothing here can reach Cloudflare. Password hashing is held to the Workers
 * PBKDF2 limit, as in production.
 */
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import { type Payload, canAccessAdmin as adminGate, createLocalReq, getAccessResults, registerFirstUserOperation } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { PASSWORD_PROVEN_CONTEXT } from '../src/collections/Users'
import { promptToStem } from '../src/lib/packs'
import type { Question, User } from '../src/payload-types'
import { type LocalPayload, emulateWorkersPbkdf2Limit, startLocalPayload } from './local-payload'

let local: LocalPayload
let restorePbkdf2: () => void
let payload: Payload
const PASSWORD = 'correct horse battery staple'

type SessionUser = User & { collection: 'users' }
const session = (user: User): SessionUser => ({ ...user, collection: 'users' })
const as = (user: User) => ({ user: session(user), overrideAccess: false as const })
const people: Record<'owner' | 'admin2' | 'editor' | 'editor2' | 'reviewer', User> = {} as never
let refs: { exam: number; subject: number; topic: number }

/** Payload's own gate for the admin panel and its server functions (throws when access is denied). */
async function canAccessAdmin(user: Partial<User> | null) {
  const req = await createLocalReq({ user: user ? ({ ...user, collection: 'users' } as SessionUser) : undefined }, payload)
  const permitted = (await getAccessResults({ req })).canAccessAdmin === true
  const gate = await adminGate({ req }).then(() => true, () => false)
  expect(gate, 'getAccessResults and the admin gate agree').toBe(permitted)
  return gate
}

let seq = 0
function questionData(over: Partial<Pick<Question, 'explanation' | 'status' | 'choices'>> = {}) {
  seq += 1
  return {
    questionId: `t-${seq}`,
    stem: promptToStem(`คำถามทดสอบที่ ${seq} **สำคัญ**`) as unknown as Question['stem'],
    choices: [{ text: 'ก', correct: true }, { text: 'ข', correct: false }],
    explanation: 'เพราะเป็นข้อที่ถูก',
    difficulty: 'medium' as const,
    status: 'draft' as Question['status'],
    exam: refs.exam,
    subject: refs.subject,
    topic: refs.topic,
    ...over,
  }
}
const setStatus = (q: Question, status: Question['status'], user: User) =>
  payload.update({ collection: 'questions', id: q.id, data: { status }, ...as(user) })
const reload = (q: Question) => payload.findByID({ collection: 'questions', id: q.id, depth: 0 })
const authorId = (q: Question) => (typeof q.createdBy === 'object' && q.createdBy ? q.createdBy.id : q.createdBy)

beforeAll(async () => {
  restorePbkdf2 = emulateWorkersPbkdf2Limit()
  local = await startLocalPayload('roles')
  payload = local.payload
}, 120_000)

afterAll(async () => {
  await local?.dispose()
  restorePbkdf2?.()
})

describe('first user', () => {
  it('becomes an admin even when the first-run form sends editor', async () => {
    expect((await payload.count({ collection: 'users' })).totalDocs).toBe(0)
    const req = await createLocalReq({}, payload)
    const { user } = await registerFirstUserOperation({
      collection: payload.collections.users,
      data: { email: 'owner@example.test', password: PASSWORD, role: 'editor' } as never,
      req,
    })
    expect(user?.role).toBe('admin')
    people.owner = await payload.findByID({ collection: 'users', id: user!.id as number })
    expect(people.owner.role).toBe('admin')
  })

  it('cannot be registered twice', async () => {
    const req = await createLocalReq({}, payload)
    await expect(
      registerFirstUserOperation({ collection: payload.collections.users, data: { email: 'second@example.test', password: PASSWORD } as never, req }),
    ).rejects.toThrow()
  })
})

describe('users and roles', () => {
  it('lets an admin add users and set their roles', async () => {
    for (const [key, role] of [['admin2', 'admin'], ['editor', 'editor'], ['editor2', 'editor'], ['reviewer', 'reviewer']] as const) {
      people[key] = await payload.create({ collection: 'users', data: { email: `${key}@example.test`, password: PASSWORD, role }, ...as(people.owner) })
      expect(people[key].role).toBe(role)
    }
  })

  it('opens the panel to admin, editor and reviewer, and to nobody else', async () => {
    expect(await canAccessAdmin(people.owner)).toBe(true)
    expect(await canAccessAdmin(people.editor)).toBe(true)
    expect(await canAccessAdmin(people.reviewer)).toBe(true)
    expect(await canAccessAdmin({ ...people.editor, role: null })).toBe(false)
    expect(await canAccessAdmin({ ...people.editor, role: 'guest' as never })).toBe(false)
    expect(await canAccessAdmin(null)).toBe(false)
  })

  it('stores a user without a role when no role is given, and that user gets nothing', async () => {
    const noRole = await payload.create({ collection: 'users', data: { email: 'norole@example.test', password: PASSWORD, role: null } })
    expect(noRole.role ?? null).toBeNull()
    expect(await canAccessAdmin(noRole)).toBe(false)
    await expect(payload.find({ collection: 'questions', ...as(noRole) })).rejects.toThrow()
    await expect(payload.find({ collection: 'exams', ...as(noRole) })).rejects.toThrow()
    await payload.delete({ collection: 'users', id: noRole.id })
  })

  it('never lets an editor change their own role or email, enforces 12-char passwords, requires password proof for self-password changes, and revokes sibling sessions', async () => {
    await expect(
      payload.update({ collection: 'users', id: people.editor.id, data: { password: 'short' }, ...as(people.editor) }),
    ).rejects.toThrow(/at least 12 characters/)
    const updated = await payload.update({ collection: 'users', id: people.editor.id, data: { role: 'admin', email: 'hijack@example.test', name: 'บรรณาธิการ' }, ...as(people.editor) })
    expect(updated.role).toBe('editor')
    expect(updated.email).toBe('editor@example.test')
    expect(updated.name).toBe('บรรณาธิการ')

    // Self-password update without server-only proof context is rejected (M10).
    await expect(
      payload.update({ collection: 'users', id: people.editor.id, data: { password: `${PASSWORD} 2` }, ...as(people.editor) }),
    ).rejects.toThrow(/verify your current password/)

    // Seed two sessions for the editor and change password while holding one (_sid).
    const firstLogin = await payload.login({ collection: 'users', data: { email: 'editor@example.test', password: PASSWORD } })
    const secondLogin = await payload.login({ collection: 'users', data: { email: 'editor@example.test', password: PASSWORD } })
    const drizzle = (payload.db as unknown as { drizzle: { all: (q: unknown) => Promise<{ id: string }[]> } }).drizzle
    const beforeSids = (await drizzle.all(sql`SELECT id FROM users_sessions WHERE _parent_id = ${people.editor.id}`)).map((r) => r.id)
    expect(beforeSids.length).toBeGreaterThanOrEqual(2)
    const keepSid = beforeSids[0]!

    await payload.update({
      collection: 'users',
      id: people.editor.id,
      data: { password: `${PASSWORD} 2` },
      context: { [PASSWORD_PROVEN_CONTEXT]: true },
      user: { ...session(people.editor), _sid: keepSid } as never,
      overrideAccess: false,
    })
    const afterSids = (await drizzle.all(sql`SELECT id FROM users_sessions WHERE _parent_id = ${people.editor.id}`)).map((r) => r.id)
    expect(afterSids).toEqual([keepSid])

    const login = await payload.login({ collection: 'users', data: { email: 'editor@example.test', password: `${PASSWORD} 2` } })
    expect(login.user?.role).toBe('editor')
    expect((await payload.findByID({ collection: 'users', id: people.editor.id })).role).toBe('editor')
    void firstLogin
    void secondLogin
  })

  it('never lets a reviewer change their own role either', async () => {
    const updated = await payload.update({ collection: 'users', id: people.reviewer.id, data: { role: 'admin' }, ...as(people.reviewer) })
    expect(updated.role).toBe('reviewer')
  })

  it('lets only admins create, edit or delete other users', async () => {
    await expect(payload.create({ collection: 'users', data: { email: 'x@example.test', password: PASSWORD, role: 'admin' }, ...as(people.editor) })).rejects.toThrow()
    await expect(payload.update({ collection: 'users', id: people.reviewer.id, data: { name: 'x' }, ...as(people.editor) })).rejects.toThrow()
    await expect(payload.delete({ collection: 'users', id: people.reviewer.id, ...as(people.editor) })).rejects.toThrow()
    const promoted = await payload.update({ collection: 'users', id: people.editor2.id, data: { role: 'reviewer' }, ...as(people.owner) })
    expect(promoted.role).toBe('reviewer')
    await payload.update({ collection: 'users', id: people.editor2.id, data: { role: 'editor' }, ...as(people.owner) })
  })

  it('lets only admins unlock an account (unlocking resets the failed-login counter)', async () => {
    for (const key of ['editor', 'reviewer'] as const) {
      await expect(
        payload.unlock({ collection: 'users', data: { email: people.owner.email } as never, overrideAccess: false, req: { user: session(people[key]) } }),
      ).rejects.toThrow()
    }
    await expect(
      payload.unlock({ collection: 'users', data: { email: people.editor.email } as never, overrideAccess: false, req: { user: session(people.owner) } }),
    ).resolves.toBe(true)
  })

  it('shows admins every user, and editors and reviewers only themselves', async () => {
    expect((await payload.find({ collection: 'users', ...as(people.owner) })).totalDocs).toBe(5)
    for (const key of ['editor', 'reviewer'] as const) {
      const { docs } = await payload.find({ collection: 'users', ...as(people[key]) })
      expect(docs.map((u) => u.id)).toEqual([people[key].id])
    }
  })
})

describe('catalog collections', () => {
  it('are read by every role and changed only by admins', async () => {
    await expect(payload.create({ collection: 'exams', data: { examId: 'x', title: 'x' }, ...as(people.editor) })).rejects.toThrow()
    await expect(payload.create({ collection: 'exams', data: { examId: 'x', title: 'x' }, ...as(people.reviewer) })).rejects.toThrow()
    const exam = await payload.create({ collection: 'exams', data: { examId: 'ocsc-test', title: 'ทดสอบ', available: true }, ...as(people.owner) })
    const subject = await payload.create({ collection: 'subjects', data: { subjectId: 'analytic', exam: exam.id, title: 'คิดวิเคราะห์', shortTitle: 'คิด', fullMarks: 100, questionCount: 50, passPct: 60 }, ...as(people.owner) })
    const topic = await payload.create({ collection: 'topics', data: { topicId: 'analytic.series', subject: subject.id, title: 'อนุกรม' }, ...as(people.owner) })
    refs = { exam: exam.id, subject: subject.id, topic: topic.id }
    expect((await payload.find({ collection: 'topics', ...as(people.reviewer) })).totalDocs).toBe(1)
    await expect(payload.update({ collection: 'subjects', id: subject.id, data: { title: 'x' }, ...as(people.editor) })).rejects.toThrow()
    await expect(payload.delete({ collection: 'topics', id: topic.id, ...as(people.reviewer) })).rejects.toThrow()
  })
})

describe('question workflow: draft → review → publish', () => {
  it('editors write drafts; the author comes from the session, not the request', async () => {
    const q = await payload.create({ collection: 'questions', data: { ...questionData(), createdBy: people.owner.id }, ...as(people.editor) })
    expect(q.status).toBe('draft')
    expect(authorId(q)).toBe(people.editor.id)
    await expect(payload.create({ collection: 'questions', data: questionData(), ...as(people.reviewer) })).rejects.toThrow()
    await expect(payload.create({ collection: 'questions', data: questionData({ status: 'published' }), ...as(people.owner) })).rejects.toThrow(/starts as a draft/)
  })

  it('runs the whole cycle with the right role at each step', async () => {
    let q = await payload.create({ collection: 'questions', data: questionData(), ...as(people.editor) })
    // Draft: the editor edits; nobody publishes straight from draft; reviewers cannot touch drafts.
    q = await payload.update({ collection: 'questions', id: q.id, data: { hint: 'ลองดูอีกครั้ง' }, ...as(people.editor) })
    expect(q.hint).toBe('ลองดูอีกครั้ง')
    await expect(setStatus(q, 'published', people.editor)).rejects.toThrow()
    await expect(setStatus(q, 'published', people.owner)).rejects.toThrow(/cannot move from draft to published/)
    await expect(setStatus(q, 'in-review', people.reviewer)).rejects.toThrow()

    // Send for review: editors (and admins) only.
    q = await setStatus(q, 'in-review', people.editor)
    expect(q.status).toBe('in-review')
    await expect(payload.update({ collection: 'questions', id: q.id, data: { hint: 'x' }, ...as(people.editor) })).rejects.toThrow()
    await expect(setStatus(q, 'published', people.editor)).rejects.toThrow()

    // In review: a reviewer cannot change the content, only the status.
    await payload.update({ collection: 'questions', id: q.id, data: { explanation: 'แก้โดยผู้ตรวจ', hint: 'แก้โดยผู้ตรวจ' }, ...as(people.reviewer) })
    expect(await reload(q)).toMatchObject({ explanation: 'เพราะเป็นข้อที่ถูก', hint: 'ลองดูอีกครั้ง', status: 'in-review' })

    // Send back, edit, resubmit.
    q = await setStatus(q, 'draft', people.reviewer)
    expect(q.status).toBe('draft')
    q = await payload.update({ collection: 'questions', id: q.id, data: { hint: 'คำใบ้ใหม่', status: 'in-review' }, ...as(people.editor) })
    expect(q).toMatchObject({ hint: 'คำใบ้ใหม่', status: 'in-review' })

    // Approve: a reviewer publishes someone else's question.
    q = await setStatus(q, 'published', people.reviewer)
    expect(q.status).toBe('published')

    // Published: editors and reviewers cannot change it; only an admin unpublishes, back to draft.
    await expect(payload.update({ collection: 'questions', id: q.id, data: { hint: 'x' }, ...as(people.editor) })).rejects.toThrow()
    await expect(setStatus(q, 'draft', people.reviewer)).rejects.toThrow()
    await expect(setStatus(q, 'in-review', people.owner)).rejects.toThrow(/cannot move from published to in-review/)
    await payload.update({ collection: 'questions', id: q.id, data: { hint: 'แก้ตอนเผยแพร่แล้ว' }, ...as(people.owner) })
    expect((await reload(q)).hint).toBe('คำใบ้ใหม่')
    q = await setStatus(q, 'draft', people.owner)
    expect(q.status).toBe('draft')
  })

  it('never lets anyone publish a question they wrote or last edited', async () => {
    let q = await payload.create({ collection: 'questions', data: questionData(), ...as(people.owner) })
    expect(authorId(q)).toBe(people.owner.id)
    q = await setStatus(q, 'in-review', people.owner)
    await expect(setStatus(q, 'published', people.owner)).rejects.toThrow(/Nobody can publish a question they wrote/)
    q = await setStatus(q, 'published', people.admin2)
    expect(q.status).toBe('published')

    // Last-editor tracking blocks self-approval even when someone else created the draft.
    let q2 = await payload.create({ collection: 'questions', data: questionData(), ...as(people.editor) })
    q2 = await payload.update({ collection: 'questions', id: q2.id, data: { hint: 'edited by admin2' }, ...as(people.admin2) })
    q2 = await setStatus(q2, 'in-review', people.admin2)
    await expect(setStatus(q2, 'published', people.admin2)).rejects.toThrow(/Nobody can publish a question they wrote or last edited/)
    q2 = await setStatus(q2, 'published', people.reviewer)
    expect(q2.status).toBe('published')
  })

  it('tracks lastEditedBy and blocks self-publish when an admin edits stem, choices, table, or tags on a draft (H6)', async () => {
    const edits: Array<{ label: string; data: Partial<Question> }> = [
      { label: 'stem', data: { stem: promptToStem('โจทย์ถูกแก้ไขโดยแอดมิน') as unknown as Question['stem'] } },
      { label: 'choices', data: { choices: [{ text: 'ก', correct: false }, { text: 'ข', correct: true }] } },
      { label: 'table', data: { table: { header: ['A', 'B'], rows: [['1', '2']] } } },
      { label: 'tags', data: { tags: [{ tag: 'modified' }] } },
    ]
    for (const { label, data } of edits) {
      let q = await payload.create({
        collection: 'questions',
        data: {
          ...questionData(),
          table: { header: ['A', 'B'], rows: [['0', '0']] },
          tags: [{ tag: 'initial' }],
        } as never,
        ...as(people.editor),
      })
      q = await payload.update({ collection: 'questions', id: q.id, data: data as never, ...as(people.admin2) })
      const editorId = typeof q.lastEditedBy === 'object' && q.lastEditedBy ? q.lastEditedBy.id : q.lastEditedBy
      expect(editorId, `lastEditedBy updated for ${label}`).toBe(people.admin2.id)
      q = await setStatus(q, 'in-review', people.admin2)
      await expect(setStatus(q, 'published', people.admin2), `self-publish blocked for ${label}`).rejects.toThrow(/Nobody can publish a question they wrote or last edited/)
      q = await setStatus(q, 'published', people.reviewer)
      expect(q.status).toBe('published')
    }
  })

  it('lets a reviewer publish a question that has no author (imported samples)', async () => {
    let q = await payload.create({ collection: 'questions', data: questionData() })
    expect(authorId(q) ?? null).toBeNull()
    q = await setStatus(q, 'in-review', people.editor)
    q = await setStatus(q, 'published', people.reviewer)
    expect(q.status).toBe('published')
  })

  it('requires an explanation and exactly one correct choice before review', async () => {
    const noExplanation = await payload.create({ collection: 'questions', data: questionData({ explanation: '' }), ...as(people.editor) })
    await expect(setStatus(noExplanation, 'in-review', people.editor)).rejects.toThrow(/explanation is required/)
    const twoCorrect = await payload.create({ collection: 'questions', data: questionData({ choices: [{ text: 'ก', correct: true }, { text: 'ข', correct: true }] }), ...as(people.editor) })
    await expect(setStatus(twoCorrect, 'in-review', people.editor)).rejects.toThrow(/Exactly one choice/)
  })

  it('lets only admins delete questions, and keeps a question when its author is deleted', async () => {
    const q = await payload.create({ collection: 'questions', data: questionData(), ...as(people.editor2) })
    await expect(payload.delete({ collection: 'questions', id: q.id, ...as(people.editor2) })).rejects.toThrow()
    await expect(payload.delete({ collection: 'questions', id: q.id, ...as(people.reviewer) })).rejects.toThrow()
    await payload.delete({ collection: 'users', id: people.editor2.id, ...as(people.owner) })
    expect(authorId(await reload(q)) ?? null).toBeNull()
    await payload.delete({ collection: 'questions', id: q.id, ...as(people.owner) })
  })
})

describe('media', () => {
  // A 1x1 PNG; sharp is off, so Payload stores the bytes as they are.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')
  const file = (name: string) => ({ data: png, mimetype: 'image/png', name: `roles-test-${name}`, size: png.length })
  // No storage plugin in tests, so Payload writes files to ./media: remove only the ones made here.
  afterAll(() => {
    const dir = join(process.cwd(), 'media')
    if (!existsSync(dir)) return
    for (const f of readdirSync(dir)) if (f.startsWith('roles-test-')) rmSync(join(dir, f))
    if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true })
  })

  it('lets editors upload images and edit alt text, but only admins replace a file', async () => {
    const doc = await payload.create({ collection: 'media', data: { alt: 'a' }, file: file(`m-${Date.now()}-a.png`), ...as(people.editor) })
    const edited = await payload.update({ collection: 'media', id: doc.id, data: { alt: 'b' }, ...as(people.editor) })
    expect(edited.alt).toBe('b')
    const stored = () => existsSync(join(process.cwd(), 'media', String(doc.filename)))
    expect(stored()).toBe(true)
    const refused = `m-${Date.now()}-b.png`
    await expect(
      payload.update({ collection: 'media', id: doc.id, data: {}, file: file(refused), ...as(people.editor) }),
    ).rejects.toThrow(/Only an admin/)
    // Refused before Payload touches files: the stored file is kept and the new one not written.
    expect(stored()).toBe(true)
    expect(existsSync(join(process.cwd(), 'media', `roles-test-${refused}`))).toBe(false)
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    await expect(
      payload.update({ collection: 'media', id: doc.id, data: {}, file: { data: svg, mimetype: 'image/svg+xml', name: 'roles-test-r.svg', size: svg.length }, ...as(people.owner) }),
    ).rejects.toThrow(/not a PNG, JPEG, WebP or GIF/)
    expect(stored()).toBe(true)
    // The type is read from the bytes, not the label: PNG bytes named .jpg are refused first...
    const mislabelled = `m-${Date.now()}-d.jpg`
    await expect(
      payload.update({ collection: 'media', id: doc.id, data: {}, file: { ...file(mislabelled), mimetype: 'image/jpeg' }, ...as(people.owner) }),
    ).rejects.toThrow(/must end in \.png/)
    expect(stored()).toBe(true)
    expect(existsSync(join(process.cwd(), 'media', `roles-test-${mislabelled}`))).toBe(false)
    // An animated PNG is stored as image/apng, which is not allowed: refused before any file work.
    const apng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAACGFjVEwAAAABAAAAAAAAAAAAAAALSURBVHjaY2RgAAAABgACMIHQLwAAAABJRU5ErkJggg==', 'base64')
    const animated = `roles-test-m-${Date.now()}-f.png`
    await expect(
      payload.update({ collection: 'media', id: doc.id, data: {}, file: { data: apng, mimetype: 'image/png', name: animated, size: apng.length }, ...as(people.owner) }),
    ).rejects.toThrow(/image\/apng is not allowed/)
    expect(stored()).toBe(true)
    expect(existsSync(join(process.cwd(), 'media', animated))).toBe(false)
    // ...and a real PNG with a generic label is still accepted.
    const generic = await payload.update({ collection: 'media', id: doc.id, data: {}, file: { ...file(`m-${Date.now()}-e.png`), mimetype: 'application/octet-stream' }, ...as(people.owner) })
    expect(generic.mimeType).toBe('image/png')
    const replaced = await payload.update({ collection: 'media', id: doc.id, data: {}, file: file(`m-${Date.now()}-c.png`), ...as(people.owner) })
    expect(replaced.filename).not.toBe(doc.filename)
    await payload.delete({ collection: 'media', id: doc.id, ...as(people.owner) })
  })

  it('lets editors edit alt text on an older non-raster record', async () => {
    // Written straight to the database, as records from before the raster-only rule were.
    const legacy = await payload.db.create({
      collection: 'media',
      data: { alt: 'old', filename: `roles-test-legacy-${Date.now()}.svg`, mimeType: 'image/svg+xml', filesize: 10 },
    })
    const edited = await payload.update({ collection: 'media', id: legacy.id, data: { alt: 'new' }, ...as(people.editor) })
    expect(edited.alt).toBe('new')
    expect(edited.mimeType).toBe('image/svg+xml')
    await payload.db.deleteOne({ collection: 'media', where: { id: { equals: legacy.id } } })
  })

  it('refuses a non-raster upload', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    await expect(
      payload.create({ collection: 'media', data: { alt: 'x' }, file: { data: svg, mimetype: 'image/svg+xml', name: 'x.svg', size: svg.length }, ...as(people.editor) }),
    ).rejects.toThrow()
  })
})

describe('the last admin', () => {
  it('cannot lose the admin role or be deleted', async () => {
    await payload.update({ collection: 'users', id: people.admin2.id, data: { role: 'editor' }, ...as(people.owner) })
    await expect(payload.update({ collection: 'users', id: people.owner.id, data: { role: 'editor' }, ...as(people.owner) })).rejects.toThrow(/last admin/)
    await expect(payload.delete({ collection: 'users', id: people.owner.id, ...as(people.owner) })).rejects.toThrow(/last admin/)
    expect((await payload.findByID({ collection: 'users', id: people.owner.id })).role).toBe('admin')
  })
})
