import { describe, expect, it } from 'vitest'
import type { KeyedPack, KeyedQuestion } from '@beeready/shared'

import { REPO_ROOT, readCatalog, readSourcePack } from '../src/lib/pack-files'
import { type CmsQuestion, ExportError, formatPackJson, planExport, toCmsFields, toKeyedPack, validateQuestions } from '../src/lib/packs'
import { SOURCE_PACK_PATHS, loadSourcePacks } from '../src/lib/source-packs'

const question: CmsQuestion = { questionId: 'q1', stem: { root: { children: [{ type: 'paragraph', children: [{ text: 'คำถาม' }] }] } }, choices: [{ text: 'ใช่', correct: true }, { text: 'ไม่', correct: false }], explanation: 'เหตุผล', subject: { subjectId: 'math' }, topic: { topicId: 'math.x' } }

const catalog = readCatalog()
const exam = catalog.exams.find((e) => e.available)!
const packPaths = catalog.exams.flatMap((e) => [...(e.subjects ?? []).map((s) => s.pack), ...(e.mocks ?? []).map((m) => m.pack)])
const source = (path: string) => readSourcePack(REPO_ROOT, path)!

/** A source question as the import stores it in the CMS, with populated relationships. */
const asCms = (q: KeyedQuestion, examId = exam.id, mock: string | null = null): CmsQuestion => ({ ...toCmsFields(q), exam: { examId }, subject: { subjectId: q.subjectId }, topic: { topicId: q.topicId }, mock })
const mock = exam.mocks![0]!
/** Every question of the exam as the import stores it: the subject packs, then the mock packs with their mock. */
const allDocs = () => [
  ...exam.subjects!.flatMap((s) => source(s.pack).questions.map((q) => asCms(q))),
  ...exam.mocks!.flatMap((m) => source(m.pack).questions.map((q) => asCms(q, exam.id, m.id))),
]

describe('question pack conversion', () => {
  it('rejects missing explanation and incorrect answer counts', () => {
    expect(validateQuestions([{ ...question, explanation: '', choices: [] }])).toHaveLength(3)
  })

  it('validates table JSON shape (header, rows, optional caption)', () => {
    expect(validateQuestions([{ ...question, table: { caption: 'ตาราง', header: ['A', 'B'], rows: [['1', '2']] } }])).toEqual([])
    expect(validateQuestions([{ ...question, table: { headers: ['A'], rows: [['1']] } }])[0]).toMatch(/table header/)
    expect(validateQuestions([{ ...question, table: { header: ['A', 'B'], rows: [['only-one']] } }])[0]).toMatch(/matching header length/)
    expect(validateQuestions([{ ...question, table: { caption: 123, header: ['A'], rows: [['1']] } }])[0]).toMatch(/caption/)
    expect(validateQuestions([{ ...question, table: 'bad' }])[0]).toMatch(/table must be an object/)
  })

  it('exports a KeyedPack with the field order of content/packs', () => {
    const pack = toKeyedPack({ id: 'test', version: 1, examId: 'exam', title: 'test', kind: 'subject', subjectId: 'math' }, [question])
    const current = source(exam.subjects![0]!.pack)
    expect(Object.keys(pack)).toEqual(Object.keys(current))
    expect(pack.questions[0]).toEqual({ id: 'q1', subjectId: 'math', topicId: 'math.x', prompt: 'คำถาม', choices: ['ใช่', 'ไม่'], answerIndex: 0, explanation: 'เหตุผล', sample: true })
  })
})

describe('source pack import/export round trip (content/packs)', () => {
  it('reads every catalog pack from content/packs with its answer key', () => {
    for (const path of packPaths) {
      const pack = source(path)
      expect(pack, path).toBeDefined()
      expect(path).toMatch(new RegExp(`\\.v${pack.version}\\.json$`))
      for (const q of pack.questions) expect(typeof q.answerIndex, q.id).toBe('number')
    }
  })

  it('preserves every pack, question and field through the CMS', () => {
    for (const path of packPaths) {
      const pack: KeyedPack = source(path)
      const output = toKeyedPack(pack, pack.questions.map((q) => asCms(q)))
      expect(output, path).toEqual(pack)
      expect(formatPackJson(output), path).toEqual(formatPackJson(pack))
      expect(JSON.parse(formatPackJson(output)), path).toEqual(pack)
    }
  })

  it('plans no new version when the published questions equal content/packs', () => {
    const docs = exam.subjects!.flatMap((s) => source(s.pack).questions.map((q) => asCms(q)))
    const plan = planExport(catalog, source, docs)
    expect(plan.changes).toEqual([])
    expect(plan.unchanged.sort()).toEqual(exam.subjects!.map((s) => s.pack).sort())
    expect(plan.catalog).toEqual(catalog)
  })

  it('plans no new version for any pack, mock exams included, and rebuilds each one at its current version', () => {
    const plan = planExport(catalog, source, allDocs())
    expect(plan.changes).toEqual([])
    expect(plan.unchanged.sort()).toEqual(packPaths.sort())
    for (const { path, pack } of plan.reproduced) expect(pack, path).toEqual(source(path))
  })

  it('exports mock-exam questions to the mock pack, not to their subject packs', () => {
    const docs = allDocs()
    const i = docs.findIndex((d) => d.mock === mock.id)
    docs[i] = { ...docs[i]!, explanation: 'คำอธิบายใหม่' }
    const plan = planExport(catalog, source, docs)
    expect(plan.changes.map(({ pack: _p, ...c }) => c)).toEqual([{ examId: exam.id, mockId: mock.id, from: mock.pack, to: mock.pack.replace(/\.v\d+\.json$/, `.v${source(mock.pack).version + 1}.json`) }])
    const [change] = plan.changes
    expect(change!.pack).toMatchObject({ id: 'mock-1', kind: 'mock', timeLimitSec: source(mock.pack).timeLimitSec })
    expect(change!.pack.questions.map((q) => q.id)).toEqual(source(mock.pack).questions.map((q) => q.id))
    expect(plan.catalog.exams.find((e) => e.id === exam.id)!.mocks![0]!.pack).toBe(change!.to)
    expect(plan.unchanged.sort()).toEqual(exam.subjects!.map((s) => s.pack).sort())
  })

  it('refuses to change the number of questions a mock exam has in the catalog, and an unknown mock', () => {
    const docs = allDocs().filter((d, i, all) => d.mock !== mock.id || i !== all.findIndex((x) => x.mock === mock.id))
    expect(() => planExport(catalog, source, docs)).toThrow(/catalog gives this mock exam 30/)
    expect(() => planExport(catalog, source, [{ ...allDocs()[0]!, mock: 'mock-9' }])).toThrow(/unknown mock exam/)
  })

  it('numbers the next version from the catalog and keeps the pack id, exam and title', () => {
    const subject = exam.subjects![0]!
    const current = source(subject.pack)
    const docs = current.questions.map((q) => asCms(q))
    docs[0] = { ...docs[0]!, hint: 'คำใบ้ใหม่' }
    const plan = planExport(catalog, source, docs)
    expect(plan.changes).toHaveLength(1)
    const [change] = plan.changes
    expect(change!.from).toBe(subject.pack)
    expect(change!.to).toBe(subject.pack.replace(/\.v\d+\.json$/, `.v${current.version + 1}.json`))
    expect(change!.pack).toMatchObject({ id: current.id, version: current.version + 1, examId: current.examId, title: current.title, kind: 'subject', subjectId: subject.id })
    expect(change!.pack.questions[0]!.hint).toBe('คำใบ้ใหม่')
    expect(plan.catalog.version).toBe(catalog.version + 1)
    expect(plan.catalog.exams.find((e) => e.id === exam.id)!.subjects![0]!.pack).toBe(change!.to)
  })

  it('refuses to drop a question that a unit or the placement quiz uses', () => {
    const subject = exam.subjects![0]!
    const [first, ...rest] = source(subject.pack).questions
    expect(() => planExport(catalog, source, rest.map((q) => asCms(q)))).toThrow(ExportError)
    expect(() => planExport(catalog, source, rest.map((q) => asCms(q)))).toThrow(first!.id)
  })

  it('refuses a topic from another subject and an unknown subject', () => {
    const [a, b] = exam.subjects!
    const docs = source(a!.pack).questions.map((q) => asCms(q))
    docs[0] = { ...docs[0]!, topic: { topicId: b!.topics[0]!.id } }
    expect(() => planExport(catalog, source, docs)).toThrow(/is not a topic of/)
    expect(() => planExport(catalog, source, [{ ...question, exam: { examId: exam.id } }])).toThrow(/unknown subject/)
  })
})

describe('GET /api/export source packs', () => {
  it('are the current content/packs files of every catalog subject and mock exam', async () => {
    const sourcePacks = await loadSourcePacks()
    expect([...SOURCE_PACK_PATHS].sort()).toEqual([...packPaths].sort())
    expect(Object.keys(sourcePacks).sort()).toEqual([...packPaths].sort())
    for (const path of packPaths) expect(sourcePacks[path], path).toEqual(source(path))
  })
})
