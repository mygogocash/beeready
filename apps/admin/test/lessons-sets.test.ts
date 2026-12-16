import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { importPacks } from '../src/lib/pack-import'
import { startLocalPayload, type LocalPayload } from './local-payload'

let local: LocalPayload

beforeAll(async () => {
  local = await startLocalPayload('lessons-sets')
  await importPacks(local.payload)
}, 120_000)

afterAll(async () => { await local?.dispose() })

const lessonDoc = (id: string) => ({
  id,
  version: 1,
  title: 'ร้อยละ',
  subtitle: 'sub',
  sections: [{ id: 's1', title: 'หัวข้อ', blocks: [{ type: 'paragraph', text: 'ข้อความ' }] }],
  quiz: ['q1', 'q2', 'q3', 'q4', 'q5'],
})

async function users() {
  const { payload } = local
  const admin = await payload.create({ collection: 'users', data: { email: 'admin@example.test', password: 'test password', role: 'admin' } })
  const editor = await payload.create({ collection: 'users', data: { email: 'editor@example.test', password: 'test password', role: 'editor' } })
  const reviewer = await payload.create({ collection: 'users', data: { email: 'reviewer@example.test', password: 'test password', role: 'reviewer' } })
  return { admin, editor, reviewer }
}

describe('lessons', () => {
  it('lets an editor write a draft but not publish, and an admin or reviewer publish a valid one', async () => {
    const { payload } = local
    const { editor, reviewer } = await users()
    const as = (user: typeof editor) => ({ user, overrideAccess: false as const })

    const draft = await payload.create({ collection: 'lessons', data: { lessonId: 'l-1', status: 'draft', doc: lessonDoc('l-1') }, ...as(editor) })
    await expect(payload.update({ collection: 'lessons', id: draft.id, data: { status: 'published' }, ...as(editor) })).rejects.toThrow(/Only an admin or reviewer/)
    await expect(payload.create({ collection: 'lessons', data: { lessonId: 'l-2', status: 'published', doc: lessonDoc('l-2') }, ...as(editor) })).rejects.toThrow(/Only an admin or reviewer/)

    const published = await payload.update({ collection: 'lessons', id: draft.id, data: { status: 'published' }, ...as(reviewer) })
    expect(published.status).toBe('published')
    // A published lesson is closed to the editor.
    await expect(payload.update({ collection: 'lessons', id: draft.id, data: { doc: lessonDoc('l-1') }, ...as(editor) })).rejects.toThrow()
  })

  it('refuses a lesson text that breaks the app rules on publish, or whose id differs', async () => {
    const { payload } = local
    const admin = (await payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, limit: 1 })).docs[0]
    const as = { user: admin, overrideAccess: false as const }
    // An unfinished draft saves; publishing it does not.
    const draft = await payload.create({ collection: 'lessons', data: { lessonId: 'l-3', status: 'draft', doc: { ...lessonDoc('l-3'), quiz: ['q1'] } }, ...as })
    await expect(payload.update({ collection: 'lessons', id: draft.id, data: { status: 'published' }, ...as })).rejects.toThrow(/quiz must have 5/)
    await expect(payload.create({ collection: 'lessons', data: { lessonId: 'l-4', status: 'draft', doc: lessonDoc('other') }, ...as })).rejects.toThrow(/must equal the lesson id/)
  })
})

describe('practice sets', () => {
  it('needs published questions to publish, and refuses empty or repeated lists', async () => {
    const { payload } = local
    const admin = (await payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, limit: 1 })).docs[0]
    const as = { user: admin, overrideAccess: false as const }
    const published = await payload.find({ collection: 'questions', where: { status: { equals: 'published' } }, limit: 2, depth: 0, overrideAccess: true })
    expect(published.docs.length).toBe(2)
    const ids = published.docs.map((q) => q.questionId)

    await expect(payload.create({ collection: 'practice-sets', data: { setId: 's-0', title: 'x', status: 'draft', questionIds: [] }, ...as })).rejects.toThrow(/at least one/)
    await expect(payload.create({ collection: 'practice-sets', data: { setId: 's-0', title: 'x', status: 'draft', questionIds: [ids[0], ids[0]] }, ...as })).rejects.toThrow(/twice/)
    await expect(payload.create({ collection: 'practice-sets', data: { setId: 's-1', title: 'x', status: 'published', questionIds: [ids[0], 'no-such-question'] }, ...as })).rejects.toThrow(/not published: no-such-question/)
    const ok = await payload.create({ collection: 'practice-sets', data: { setId: 's-2', title: 'ชุด 1', status: 'published', questionIds: ids }, ...as })
    expect(ok.status).toBe('published')
  })
})

describe('content/kru import and export', () => {
  it('copies the app lessons and sets once, and previews them back as the same files', async () => {
    const { importKruContent } = await import('../src/lib/kru-import')
    const { kruExportPreview } = await import('../src/lib/kru-content')
    const { payload } = local
    const first = await importKruContent(payload)
    expect(first.lessons).toBe(3)
    expect(first.sets).toBeGreaterThan(0)
    const again = await importKruContent(payload)
    expect(again.lessons + again.sets).toBe(0)

    const admin = (await payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, limit: 1 })).docs[0]
    const preview = await kruExportPreview(payload, admin)
    const { readFileSync } = await import('node:fs')
    const { REPO_ROOT } = await import('../src/lib/pack-files')
    expect(preview.lessons.length).toBeGreaterThanOrEqual(3)
    for (const l of preview.lessons.filter((x) => x.doc.id.startsWith('a-'))) {
      expect(l.doc).toEqual(JSON.parse(readFileSync(`${REPO_ROOT}/${l.path}`, 'utf8')))
    }
    // Other tests in this file published a set of their own: every set of the app's file is there, unchanged.
    const file = JSON.parse(readFileSync(`${REPO_ROOT}/${preview.sets.path}`, 'utf8')) as { sets: Record<string, string[]> }
    for (const [id, ids] of Object.entries(file.sets)) expect(preview.sets.file.sets[id]).toEqual(ids)
  })
})

describe('exam settings', () => {
  it('lets only an admin save checked official dates and full-set times, and previews them as settings.json', async () => {
    const { payload } = local
    const admin = (await payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, limit: 1 })).docs[0]
    const editor = (await payload.find({ collection: 'users', where: { role: { equals: 'editor' } }, limit: 1 })).docs[0]
    const as = (user: typeof admin) => ({ user, overrideAccess: false as const })
    const good = [{ id: 'kru-2570-apply', type: 'apply', day: '2027-01-05', until: '2027-01-11', note: 'รับสมัคร', confirmed: true }]

    await expect(payload.create({ collection: 'kru-settings', data: { key: 'official-dates', value: good }, ...as(editor) })).rejects.toThrow()
    await expect(payload.create({ collection: 'kru-settings', data: { key: 'official-dates', value: [{ ...good[0], day: '2027-02-31' }] }, ...as(admin) })).rejects.toThrow(/real date/)
    await expect(payload.create({ collection: 'kru-settings', data: { key: 'official-dates', value: [{ ...good[0], until: '2027-01-01' }] }, ...as(admin) })).rejects.toThrow(/until is before/)
    await expect(payload.create({ collection: 'kru-settings', data: { key: 'full-sets', value: [{ setId: 'a-full-1', minutes: 0, confirmed: true }] }, ...as(admin) })).rejects.toThrow(/whole number from 1 to/)

    await payload.create({ collection: 'kru-settings', data: { key: 'official-dates', value: good }, ...as(admin) })
    await payload.create({ collection: 'kru-settings', data: { key: 'full-sets', value: [{ setId: 'a-full-1', minutes: 150, confirmed: true }] }, ...as(admin) })

    const { kruExportPreview } = await import('../src/lib/kru-content')
    const preview = await kruExportPreview(payload, editor)
    expect(preview.settings.path).toBe('content/kru/settings.json')
    expect(preview.settings.file).toEqual({ version: 1, officialDates: good, fullSets: [{ setId: 'a-full-1', minutes: 150, confirmed: true }] })
  })
})
