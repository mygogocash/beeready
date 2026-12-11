/**
 * Roles and the question workflow, through Payload's local API with overrideAccess: false and one
 * user per role. The database is a temporary local D1 (a Wrangler config with only a local binding,
 * persisted in a temp dir), built by running the real migrations: nothing here can reach Cloudflare.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { sqliteD1Adapter } from '@payloadcms/db-d1-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { type Migration, type Payload, buildConfig, canAccessAdmin as adminGate, createLocalReq, getAccessResults, getPayload, registerFirstUserOperation } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type PlatformProxy, getPlatformProxy } from 'wrangler'

import { collections } from '../src/collections'
import { promptToStem } from '../src/lib/packs'
import { migrations } from '../src/migrations'
import type { Question, User } from '../src/payload-types'

let dir: string
let proxy: PlatformProxy<{ D1: D1Database }>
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
  dir = mkdtempSync(join(tmpdir(), 'beeready-admin-roles-'))
  writeFileSync(
    join(dir, 'wrangler.json'),
    JSON.stringify({ name: 'beeready-admin-roles-test', compatibility_date: '2026-12-01', d1_databases: [{ binding: 'D1', database_name: 'roles-test', database_id: 'roles-test' }] }),
  )
  proxy = await getPlatformProxy<{ D1: D1Database }>({ configPath: join(dir, 'wrangler.json'), persist: { path: join(dir, 'state') }, remoteBindings: false })
  const config = buildConfig({
    admin: { user: 'users' },
    collections,
    editor: lexicalEditor(),
    secret: 'roles-test-secret-not-used-anywhere-else',
    db: sqliteD1Adapter({ binding: proxy.env.D1, push: false }),
    telemetry: false,
  })
  payload = await getPayload({ config })
  await payload.db.migrate({ migrations: migrations as unknown as Migration[] })
}, 120_000)

afterAll(async () => {
  await payload?.destroy()
  await proxy?.dispose()
  if (dir) rmSync(dir, { recursive: true, force: true })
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

  it('never lets an editor change their own role, but lets them change their name and password', async () => {
    const updated = await payload.update({ collection: 'users', id: people.editor.id, data: { role: 'admin', name: 'บรรณาธิการ' }, ...as(people.editor) })
    expect(updated.role).toBe('editor')
    expect(updated.name).toBe('บรรณาธิการ')
    await payload.update({ collection: 'users', id: people.editor.id, data: { password: `${PASSWORD} 2` }, ...as(people.editor) })
    const login = await payload.login({ collection: 'users', data: { email: 'editor@example.test', password: `${PASSWORD} 2` } })
    expect(login.user?.role).toBe('editor')
    expect((await payload.findByID({ collection: 'users', id: people.editor.id })).role).toBe('editor')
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

  it('never lets anyone publish a question they wrote', async () => {
    let q = await payload.create({ collection: 'questions', data: questionData(), ...as(people.owner) })
    expect(authorId(q)).toBe(people.owner.id)
    q = await setStatus(q, 'in-review', people.owner)
    await expect(setStatus(q, 'published', people.owner)).rejects.toThrow(/Nobody can publish a question they wrote/)
    q = await setStatus(q, 'published', people.admin2)
    expect(q.status).toBe('published')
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

describe('the last admin', () => {
  it('cannot lose the admin role or be deleted', async () => {
    await payload.update({ collection: 'users', id: people.admin2.id, data: { role: 'editor' }, ...as(people.owner) })
    await expect(payload.update({ collection: 'users', id: people.owner.id, data: { role: 'editor' }, ...as(people.owner) })).rejects.toThrow(/last admin/)
    await expect(payload.delete({ collection: 'users', id: people.owner.id, ...as(people.owner) })).rejects.toThrow(/last admin/)
    expect((await payload.findByID({ collection: 'users', id: people.owner.id })).role).toBe('admin')
  })
})
