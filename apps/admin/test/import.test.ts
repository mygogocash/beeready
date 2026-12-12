/**
 * `import:packs` on a temporary local D1 built by the real migrations (see local-payload.ts): the
 * catalog and every pack in content/packs go into the CMS as published questions with no author,
 * a second run changes nothing, and an export preview from the CMS rebuilds content/packs exactly.
 */
import type { Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { IMPORT_PACKS_CONTEXT } from '../src/collections/Questions'
import { REPO_ROOT, catalogPackPaths, previewPacks, publicAnswerFields, readCatalog, readSourcePack } from '../src/lib/pack-files'
import { IMPORTED_COLLECTIONS, importPacks } from '../src/lib/pack-import'
import { type CmsQuestion, promptToStem } from '../src/lib/packs'
import type { Question } from '../src/payload-types'
import { type LocalPayload, emulateWorkersPbkdf2Limit, startLocalPayload } from './local-payload'

let local: LocalPayload
let restorePbkdf2: () => void
let payload: Payload

const catalog = readCatalog()
const packs = catalogPackPaths(catalog).map((path) => ({ path, pack: readSourcePack(REPO_ROOT, path)! }))
const counts = async () =>
  Object.fromEntries(await Promise.all([...IMPORTED_COLLECTIONS, 'media', 'users'].map(async (c) => [c, (await payload.count({ collection: c as 'exams' })).totalDocs])))
const published = async () =>
  (await payload.find({ collection: 'questions', where: { status: { equals: 'published' } }, pagination: false, depth: 2, sort: 'id' })).docs as unknown as CmsQuestion[]

beforeAll(async () => {
  restorePbkdf2 = emulateWorkersPbkdf2Limit()
  local = await startLocalPayload('import')
  payload = local.payload
}, 120_000)

afterAll(async () => {
  await local?.dispose()
  restorePbkdf2?.()
})

describe('import:packs', () => {
  it('imports the catalog and all 100 questions as published, with no author', async () => {
    const report = await importPacks(payload)
    expect(report.created).toEqual({ exams: 4, subjects: 3, topics: 15, questions: 100 })
    expect(report.differs).toEqual([])
    expect(await counts()).toEqual({ exams: 4, subjects: 3, topics: 15, questions: 100, media: 0, users: 0 })

    const docs = (await payload.find({ collection: 'questions', pagination: false, depth: 0, sort: 'id' })).docs
    expect(docs.every((d) => d.status === 'published' && d.createdBy == null && d.sample === true && d.source === 'original')).toBe(true)
    // Ids and order: created in pack order, subject packs first, then the mock exam.
    expect(docs.map((d) => d.questionId)).toEqual(packs.flatMap(({ pack }) => pack.questions.map((q) => q.id)))
    expect(docs.filter((d) => !d.mock)).toHaveLength(70)
    expect(docs.filter((d) => d.mock === 'mock-1').map((d) => d.questionId)).toEqual(readSourcePack(REPO_ROOT, catalog.exams[0]!.mocks![0]!.pack)!.questions.map((q) => q.id))
  })

  it('changes nothing when run again', async () => {
    const before = await payload.find({ collection: 'questions', pagination: false, depth: 0, sort: 'id' })
    const report = await importPacks(payload)
    expect(report.created).toEqual({ exams: 0, subjects: 0, topics: 0, questions: 0 })
    expect(report.existing).toEqual({ exams: 4, subjects: 3, topics: 15, questions: 100 })
    expect(report.differs).toEqual([])
    const after = await payload.find({ collection: 'questions', pagination: false, depth: 0, sort: 'id' })
    expect(after.docs).toEqual(before.docs)
  })

  it('round trip: an export preview from the CMS rebuilds every content/packs file byte for byte', async () => {
    const preview = previewPacks({ questions: await published() })
    expect(preview.map((p) => [p.file, p.identical, p.questions])).toEqual(packs.map(({ path, pack }) => [`content${path}`, true, pack.questions.length]))
    expect(publicAnswerFields()).toEqual([])
  })

  it("keeps mock-exam questions out of a subject's practice export", async () => {
    // The filter GET /api/export uses for ?subject=english.
    const english = await payload.find({ collection: 'questions', where: { status: { equals: 'published' }, 'subject.subjectId': { equals: 'english' }, mock: { exists: false } }, pagination: false, depth: 0 })
    expect(english.docs.map((d) => d.questionId).sort()).toEqual(readSourcePack(REPO_ROOT, '/packs/ocsc-a/english.v2.json')!.questions.map((q) => q.id).sort())
  })

  it('reports a question edited in the CMS and leaves it as it is', async () => {
    const [first] = (await payload.find({ collection: 'questions', where: { questionId: { equals: 'ana-001' } }, depth: 0 })).docs
    await payload.update({ collection: 'questions', id: first!.id, data: { hint: 'คำใบ้ที่แก้ใน CMS' } })
    const report = await importPacks(payload)
    expect(report.created.questions).toBe(0)
    expect(report.differs).toEqual(['questions ana-001: hint differ from content/packs/ocsc-a/analytic.v2.json'])
    expect((await payload.findByID({ collection: 'questions', id: first!.id })).hint).toBe('คำใบ้ที่แก้ใน CMS')
  })

  it('creates published questions only through the import, and never for a signed-in user', async () => {
    const [topic] = (await payload.find({ collection: 'topics', depth: 1, limit: 1 })).docs
    const subject = topic!.subject as { id: number; exam: number | { id: number } }
    const exam = typeof subject.exam === 'object' ? subject.exam.id : subject.exam
    const data = {
      questionId: 'import-guard',
      stem: promptToStem('คำถามที่ต้องเริ่มเป็นฉบับร่าง') as unknown as Question['stem'],
      choices: [{ text: 'ก', correct: true }, { text: 'ข', correct: false }],
      explanation: 'เพราะ',
      difficulty: 'medium' as const,
      exam,
      subject: subject.id,
      topic: topic!.id,
      status: 'published' as const,
    }
    await expect(payload.create({ collection: 'questions', data })).rejects.toThrow(/starts as a draft/)
    const admin = await payload.create({ collection: 'users', data: { email: 'import-guard@example.test', password: 'correct horse battery staple', role: 'admin' } })
    await expect(
      payload.create({ collection: 'questions', data, context: { [IMPORT_PACKS_CONTEXT]: true }, user: { ...admin, collection: 'users' }, overrideAccess: false }),
    ).rejects.toThrow(/starts as a draft/)
    expect((await payload.count({ collection: 'questions', where: { questionId: { equals: 'import-guard' } } })).totalDocs).toBe(0)
  })
})
