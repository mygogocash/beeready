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
    await expect(payload.create({ collection: 'practice-sets', data: { setId: 's-1', title: 'x', status: 'published', questionIds: [ids[0], 'no-such-question'] }, ...as })).rejects.toThrow(/starts as a draft/)
    const badDraft = await payload.create({ collection: 'practice-sets', data: { setId: 's-1', title: 'x', status: 'draft', questionIds: [ids[0], 'no-such-question'] }, ...as })
    const reviewer = (await payload.find({ collection: 'users', where: { role: { equals: 'reviewer' } }, limit: 1 })).docs[0]
    await expect(payload.update({ collection: 'practice-sets', id: badDraft.id, data: { status: 'published' }, user: reviewer, overrideAccess: false })).rejects.toThrow(/not published: no-such-question/)
    const okDraft = await payload.create({ collection: 'practice-sets', data: { setId: 's-2', title: 'ชุด 1', status: 'draft', questionIds: ids }, ...as })
    const ok = await payload.update({ collection: 'practice-sets', id: okDraft.id, data: { status: 'published' }, user: reviewer, overrideAccess: false })
    expect(ok.status).toBe('published')
  })

  it('enforces strict four-eyes draft-only create and IMPORT_KRU_CONTEXT guards on lessons, sets, and settings', async () => {
    const { IMPORT_KRU_CONTEXT } = await import('../src/lib/kru-flags')
    const { payload } = local
    const admin = (await payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, limit: 1 })).docs[0]
    const published = await payload.find({ collection: 'questions', where: { status: { equals: 'published' } }, limit: 1, depth: 0, overrideAccess: true })
    const ids = published.docs.map((q) => q.questionId)

    // Admin cannot bypass draft-only create even with IMPORT_KRU_CONTEXT.
    await expect(payload.create({ collection: 'lessons', data: { lessonId: 'l-direct-pub', status: 'published', doc: lessonDoc('l-direct-pub') }, user: admin, overrideAccess: false, context: { [IMPORT_KRU_CONTEXT]: true } })).rejects.toThrow(/starts as a draft/)
    await expect(payload.create({ collection: 'practice-sets', data: { setId: 's-direct-pub', title: 'x', status: 'published', questionIds: ids }, user: admin, overrideAccess: false, context: { [IMPORT_KRU_CONTEXT]: true } })).rejects.toThrow(/starts as a draft/)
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
    const { exportPreview } = await import('../src/lib/export-preview')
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
    const reviewer = (await payload.find({ collection: 'users', where: { role: { equals: 'reviewer' } }, limit: 1 })).docs[0]
    // import:kru questions must not break catalog pack exportPreview (filtered to catalog.v1.json exam IDs).
    const packPreview = await exportPreview(payload, admin)
    expect(packPreview.published).toBe(100)
    expect(packPreview.packs).toEqual([])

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

    // Publish a practice set referencing >100 published questions via chunked D1 lookups.
    const allPublished = await payload.find({ collection: 'questions', where: { status: { equals: 'published' } }, limit: 120, depth: 0, select: { questionId: true }, overrideAccess: true })
    expect(allPublished.docs.length).toBeGreaterThan(100)
    const bigDraft = await payload.create({ collection: 'practice-sets', data: { setId: 's-chunked', title: 'ชุดใหญ่', status: 'draft', questionIds: allPublished.docs.map((q) => q.questionId) }, user: admin, overrideAccess: false })
    const bigPub = await payload.update({ collection: 'practice-sets', id: bigDraft.id, data: { status: 'published' }, user: reviewer, overrideAccess: false })
    expect(bigPub.status).toBe('published')
  })
})

describe('questions Wave 2 hardening', () => {
  it('validates table shape, rejects explanation: null on review, and stores stemHash for duplicate detection', async () => {
    const { payload } = local
    const { promptToStem } = await import('../src/lib/packs')
    const admin = (await payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, limit: 1 })).docs[0]
    const topic = (await payload.find({ collection: 'topics', depth: 1, limit: 1 })).docs[0]!
    const subject = topic.subject as { id: number; exam: number | { id: number } }
    const exam = typeof subject.exam === 'object' ? subject.exam.id : subject.exam
    const base = {
      stem: promptToStem('คำถามทดสอบแฮชเฉพาะ') as never,
      choices: [{ text: 'ก', correct: true }, { text: 'ข', correct: false }],
      explanation: 'คำอธิบาย',
      difficulty: 'medium' as const,
      exam,
      subject: subject.id,
      topic: topic.id,
      status: 'draft' as const,
    }
    await expect(
      payload.create({ collection: 'questions', data: { ...base, questionId: 'q-bad-table', table: { headers: ['A'], rows: [['1']] } }, user: admin, overrideAccess: false }),
    ).rejects.toThrow(/Invalid table/)

    const q = await payload.create({ collection: 'questions', data: { ...base, questionId: 'q-hash-1', table: { header: ['A', 'B'], rows: [['1', '2']] } }, user: admin, overrideAccess: false })
    expect(q.stemHash).toMatch(/^[0-9a-f]{64}$/)

    await expect(
      payload.update({ collection: 'questions', id: q.id, data: { status: 'in-review', explanation: null }, user: admin, overrideAccess: false }),
    ).rejects.toThrow(/explanation is required/)

    const qDup = await payload.create({ collection: 'questions', data: { ...base, questionId: 'q-hash-2', stem: promptToStem('  คำถามทดสอบแฮชเฉพาะ  ') as never }, user: admin, overrideAccess: false })
    expect(qDup.stemHash).toBe(q.stemHash)
  })
})

describe('exam settings', () => {
  it('lets only an admin save checked official dates and full-set times, and previews them as settings.json', async () => {
    const { payload } = local
    const { IMPORT_KRU_CONTEXT } = await import('../src/lib/kru-flags')
    const admin = (await payload.find({ collection: 'users', where: { role: { equals: 'admin' } }, limit: 1 })).docs[0]
    const editor = (await payload.find({ collection: 'users', where: { role: { equals: 'editor' } }, limit: 1 })).docs[0]
    const as = (user: typeof admin) => ({ user, overrideAccess: false as const })
    const good = [{ id: 'kru-2570-apply', type: 'apply', day: '2027-01-05', until: '2027-01-11', note: 'รับสมัคร', confirmed: true }]

    await expect(payload.create({ collection: 'kru-settings', data: { key: 'official-dates', value: good }, ...as(editor) })).rejects.toThrow()
    await expect(payload.create({ collection: 'kru-settings', data: { key: 'official-dates', value: [{ ...good[0], day: '2027-02-31' }] }, ...as(admin) })).rejects.toThrow(/real date/)
    await expect(payload.create({ collection: 'kru-settings', data: { key: 'official-dates', value: [{ ...good[0], until: '2027-01-01' }] }, ...as(admin) })).rejects.toThrow(/until is before/)
    await expect(payload.create({ collection: 'kru-settings', data: { key: 'full-sets', value: [{ setId: 'a-full-1', minutes: 0, confirmed: true }] }, ...as(admin) })).rejects.toThrow(/whole number from 1 to/)
    await expect(payload.create({ collection: 'kru-settings', data: { key: 'official-dates', value: [{ ...good[0], source: 'javascript:alert(1)' }] }, ...as(admin), context: { [IMPORT_KRU_CONTEXT]: true } })).rejects.toThrow(/https URL/)

    const saved = await payload.create({ collection: 'kru-settings', data: { key: 'official-dates', value: good }, ...as(admin) })
    const renamed = await payload.update({ collection: 'kru-settings', id: saved.id, data: { key: 'full-sets' }, ...as(admin) })
    expect(renamed.key).toBe('official-dates')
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
