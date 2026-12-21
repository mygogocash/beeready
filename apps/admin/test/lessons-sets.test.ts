import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { DEFAULT_SET_RULES } from '@beeready/shared'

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

  it('enforces slug validation, immutability, reviewer content lock, admin-only unpublish, and anti-self-approval', async () => {
    const { payload } = local
    const admin = (await payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, limit: 1 })).docs[0]
    const editor = (await payload.find({ collection: 'users', where: { role: { equals: 'editor' } }, limit: 1 })).docs[0]
    const reviewer = (await payload.find({ collection: 'users', where: { role: { equals: 'reviewer' } }, limit: 1 })).docs[0]
    const as = (user: typeof admin) => ({ user, overrideAccess: false as const })

    // Invalid slugs (traversal, prototype keys, uppercase) are rejected.
    await expect(payload.create({ collection: 'lessons', data: { lessonId: '../evil', status: 'draft', doc: lessonDoc('../evil') }, ...as(editor) })).rejects.toThrow()
    await expect(payload.create({ collection: 'lessons', data: { lessonId: '__proto__', status: 'draft', doc: lessonDoc('__proto__') }, ...as(editor) })).rejects.toThrow()

    // Author (admin) cannot self-approve a valid draft they created.
    const own = await payload.create({ collection: 'lessons', data: { lessonId: 'l-self', status: 'draft', doc: lessonDoc('l-self') }, ...as(admin) })
    await expect(payload.update({ collection: 'lessons', id: own.id, data: { status: 'published' }, ...as(admin) })).rejects.toThrow(/Nobody can publish a lesson they wrote or last edited/)

    // Reviewer cannot edit doc content (field access strips it), and lessonId is immutable.
    const tampered = await payload.update({ collection: 'lessons', id: own.id, data: { lessonId: 'l-renamed', doc: { ...lessonDoc('l-self'), title: 'HACKED' } }, ...as(reviewer) })
    expect(tampered.lessonId).toBe('l-self')
    expect((tampered.doc as { title?: string }).title).toBe('ร้อยละ')

    // Reviewer can publish another user's draft, but cannot unpublish it (admin-only).
    const pub = await payload.update({ collection: 'lessons', id: own.id, data: { status: 'published' }, ...as(reviewer) })
    expect(pub.status).toBe('published')
    await expect(payload.update({ collection: 'lessons', id: own.id, data: { status: 'draft' }, ...as(reviewer) })).rejects.toThrow(/Only an admin can unpublish/)
    const unpub = await payload.update({ collection: 'lessons', id: own.id, data: { status: 'draft' }, ...as(admin) })
    expect(unpub.status).toBe('draft')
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

  it('enforces slug validation, anti-self-approval, reviewer content lock, and admin-only unpublish on practice sets', async () => {
    const { payload } = local
    const admin = (await payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, limit: 1 })).docs[0]
    const reviewer = (await payload.find({ collection: 'users', where: { role: { equals: 'reviewer' } }, limit: 1 })).docs[0]
    const as = (user: typeof admin) => ({ user, overrideAccess: false as const })
    const published = await payload.find({ collection: 'questions', where: { status: { equals: 'published' } }, limit: 1, depth: 0, overrideAccess: true })
    const ids = published.docs.map((q) => q.questionId)

    await expect(payload.create({ collection: 'practice-sets', data: { setId: '../bad', title: 'x', status: 'draft', questionIds: ids }, ...as(admin) })).rejects.toThrow()
    const own = await payload.create({ collection: 'practice-sets', data: { setId: 's-self', title: 'Orig', status: 'draft', questionIds: ids }, ...as(admin) })
    await expect(payload.update({ collection: 'practice-sets', id: own.id, data: { status: 'published' }, ...as(admin) })).rejects.toThrow(/Nobody can publish a set they wrote or last edited/)

    const pub = await payload.update({ collection: 'practice-sets', id: own.id, data: { setId: 's-renamed', title: 'HACKED', status: 'published' }, ...as(reviewer) })
    expect(pub.setId).toBe('s-self')
    expect(pub.title).toBe('Orig')
    expect(pub.status).toBe('published')
    await expect(payload.update({ collection: 'practice-sets', id: own.id, data: { status: 'draft' }, ...as(reviewer) })).rejects.toThrow(/Only an admin can unpublish/)
  })
})

describe('content/kru import and export', () => {
  it('copies the app questions, lessons and sets once, and previews them back as the same files', async () => {
    const { importKruContent } = await import('../src/lib/kru-import')
    const { kruExportPreview } = await import('../src/lib/kru-content')
    const { payload } = local
    const { readdirSync } = await import('node:fs')
    const { REPO_ROOT: root } = await import('../src/lib/pack-files')
    const lessonFiles = readdirSync(`${root}/content/kru/lessons`).filter((f) => f.endsWith('.json')).length
    const first = await importKruContent(payload)
    expect(first.questions).toBeGreaterThan(0)
    expect(first.lessons).toBe(lessonFiles)
    expect(first.sets).toBeGreaterThan(0)
    const again = await importKruContent(payload)
    expect(again.questions + again.lessons + again.sets).toBe(0)

    // Imported questions exist as published so sets can be republished without missing-question errors.
    const kruQ = await payload.find({ collection: 'questions', where: { questionId: { equals: 'kru-an-01' }, status: { equals: 'published' } }, limit: 1, depth: 0, overrideAccess: true })
    expect(kruQ.docs).toHaveLength(1)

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
    expect(preview.settings.file).toEqual({
      version: 1,
      officialDates: good,
      fullSets: [{ setId: 'a-full-1', minutes: 150, confirmed: true }],
      pricing: { month: 45, year: 245, yearList: 540 },
      promo: { spots: 0, days: 60, trialDays: 30 },
      sessions: { maxDevices: 2 },
      learning: { dailyPlanSize: 10, subjectPassPct: {} },
      setRules: DEFAULT_SET_RULES,
    })
  })
})
