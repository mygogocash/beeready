/**
 * `import:packs`: copies the catalog's exams, subjects and topics, and every question of the catalog's
 * packs in content/packs (KeyedPack, with the answer key), into the CMS. Node.js/Bun only.
 *
 * - Subject packs give the practice questions; mock packs give the mock-exam questions, which keep
 *   their mock in the question's `mock` field so an export writes them back to the mock's pack.
 * - Questions keep their ids and pack order (created in that order), and are created as published
 *   with no author: the app already serves them (see IMPORT_PACKS_CONTEXT).
 * - Idempotent: a record whose id is already in the CMS is never changed. A second run creates
 *   nothing, and a record that differs from the packs (an edit made in the CMS) is reported and
 *   left as it is.
 * - It never reads or writes users.
 */
import { isDeepStrictEqual } from 'node:util'

import type { KeyedQuestion } from '@beeready/shared'
import type { Payload } from 'payload'

import { IMPORT_PACKS_CONTEXT } from '../collections/Questions'
import type { Question } from '../payload-types'
import { REPO_ROOT, readCatalog, readSourcePack } from './pack-files'
import { type CmsQuestion, toCmsFields, toKeyedQuestion } from './packs'

type Collection = 'exams' | 'subjects' | 'topics' | 'questions'
export const IMPORTED_COLLECTIONS: readonly Collection[] = ['exams', 'subjects', 'topics', 'questions']

export interface ImportReport {
  created: Record<Collection, number>
  /** Already in the CMS, by id: left unchanged. */
  existing: Record<Collection, number>
  /** Records already in the CMS that differ from the catalog or packs (left unchanged). */
  differs: string[]
}

const idOf = (value: unknown) => (value && typeof value === 'object' ? (value as { id?: unknown }).id : value)
const same = (a: unknown, b: unknown) => isDeepStrictEqual(idOf(a) ?? null, idOf(b) ?? null)

const BATCH_CONCURRENCY = 4

async function mapBatched<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  for (let i = 0; i < items.length; i += concurrency) {
    const chunk = items.slice(i, i + concurrency)
    const done = await Promise.all(chunk.map(fn))
    for (let j = 0; j < done.length; j += 1) results[i + j] = done[j]!
  }
  return results
}

export async function importPacks(payload: Payload, options: { root?: string; log?: (line: string) => void } = {}): Promise<ImportReport> {
  const root = options.root ?? REPO_ROOT
  const log = options.log ?? (() => {})
  const catalog = readCatalog(root)
  const report: ImportReport = {
    created: { exams: 0, subjects: 0, topics: 0, questions: 0 },
    existing: { exams: 0, subjects: 0, topics: 0, questions: 0 },
    differs: [],
  }
  const all = async <C extends Collection>(collection: C, depth: number) => (await payload.find({ collection, pagination: false, depth, sort: 'id' })).docs
  const [examDocs, subjectDocs, topicDocs, questionDocs] = await Promise.all([
    all('exams', 0),
    all('subjects', 0),
    all('topics', 0),
    all('questions', 1),
  ])
  const exams = new Map(examDocs.map((d) => [d.examId, d]))
  const subjects = new Map(subjectDocs.map((d) => [d.subjectId, d]))
  const topics = new Map(topicDocs.map((d) => [d.topicId, d]))
  const questions = new Map(questionDocs.map((d) => [d.questionId, d]))

  /** Creates a catalog record when its id is new; otherwise reports any field that differs. */
  async function ensure<C extends 'exams' | 'subjects' | 'topics'>(collection: C, key: string, existing: { id: number } | undefined, data: Record<string, unknown>) {
    if (!existing) {
      const doc = await payload.create({ collection, data: data as never })
      report.created[collection] += 1
      return doc.id
    }
    report.existing[collection] += 1
    const fields = Object.keys(data).filter((k) => !same((existing as Record<string, unknown>)[k], data[k]))
    if (fields.length) report.differs.push(`${collection} ${key}: ${fields.join(', ')} differ from the catalog`)
    return existing.id
  }

  for (const exam of catalog.exams) {
    const examId = await ensure('exams', exam.id, exams.get(exam.id), {
      examId: exam.id, title: exam.title, subtitle: exam.subtitle, available: exam.available, realMinutes: exam.realMinutes, realQuestionCount: exam.realQuestionCount,
    })
    const subjectIds = new Map<string, number>()
    const topicIds = new Map<string, number>()
    for (const subject of exam.subjects ?? []) {
      const subjectDoc = await ensure('subjects', subject.id, subjects.get(subject.id), {
        subjectId: subject.id, exam: examId, title: subject.title, shortTitle: subject.shortTitle, fullMarks: subject.fullMarks, questionCount: subject.questionCount, passPct: subject.passPct,
      })
      subjectIds.set(subject.id, subjectDoc)
      const ensuredTopics = await mapBatched(subject.topics, BATCH_CONCURRENCY, async (topic) => ({
        key: topic.id,
        id: await ensure('topics', topic.id, topics.get(topic.id), { topicId: topic.id, subject: subjectDoc, title: topic.title }),
      }))
      for (const t of ensuredTopics) topicIds.set(t.key, t.id)
    }

    const packs: { path: string; mock: string | null }[] = [
      ...(exam.subjects ?? []).map((s) => ({ path: s.pack, mock: null as string | null })),
      ...(exam.mocks ?? []).map((m) => ({ path: m.pack, mock: m.id })),
    ]
    for (const { path, mock } of packs) {
      const pack = readSourcePack(root, path)
      if (!pack) throw new Error(`missing source pack content${path}`)
      let created = 0
      for (const q of pack.questions) {
        const existing = questions.get(q.id)
        if (existing) {
          report.existing.questions += 1
          const problems = questionDiffers(existing, q, mock)
          if (problems.length) report.differs.push(`questions ${q.id}: ${problems.join(', ')} differ from content${path}`)
          continue
        }
        const subject = subjectIds.get(q.subjectId)
        const topic = topicIds.get(q.topicId)
        if (subject === undefined || topic === undefined) throw new Error(`${q.id}: unknown subject ${q.subjectId} or topic ${q.topicId} in ${exam.id}`)
        const fields = toCmsFields(q)
        await payload.create({
          collection: 'questions',
          context: { [IMPORT_PACKS_CONTEXT]: true },
          data: {
            ...fields,
            stem: fields.stem as Question['stem'],
            table: fields.table as unknown as Question['table'],
            difficulty: 'medium',
            exam: examId,
            subject,
            topic,
            mock: mock as Question['mock'],
            source: 'original',
            status: 'published',
            sample: true,
            reportedByUsers: 0,
          },
        })
        created += 1
      }
      report.created.questions += created
      log(`content${path}: ${pack.questions.length} questions, ${created} created, ${pack.questions.length - created} already in the CMS`)
    }
  }
  return report
}

/** The fields of a CMS question (depth >= 1) that differ from its source question. */
function questionDiffers(doc: Question, q: KeyedQuestion, mock: string | null): string[] {
  const problems: string[] = []
  const asPack = toKeyedQuestion(doc as unknown as CmsQuestion)
  for (const key of new Set([...Object.keys(asPack), ...Object.keys(q)]) as Set<keyof KeyedQuestion>) {
    if (!isDeepStrictEqual(asPack[key], q[key])) problems.push(key)
  }
  if (doc.status !== 'published') problems.push(`status (${doc.status})`)
  if ((doc.mock ?? null) !== mock) problems.push(`mock (${doc.mock ?? 'none'})`)
  return problems
}
