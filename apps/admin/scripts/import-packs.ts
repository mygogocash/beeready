/**
 * Imports the catalog's exams, subjects and topics, and the questions of every subject pack, from
 * the source packs in content/packs (KeyedPack, with the answer key). Questions start as drafts.
 * Mock-exam packs are not imported: the admin manages subject packs only.
 */
import { getPayload } from 'payload'

import { REPO_ROOT, readCatalog, readSourcePack } from '../src/lib/pack-files'
import { toCmsFields } from '../src/lib/packs'
import config from '../src/payload.config'
import type { Question } from '../src/payload-types'

const payload = await getPayload({ config })
try {
  const catalog = readCatalog()
  for (const exam of catalog.exams) {
    const e = await payload.create({ collection: 'exams', data: { examId: exam.id, title: exam.title, subtitle: exam.subtitle, available: exam.available, realMinutes: exam.realMinutes, realQuestionCount: exam.realQuestionCount } })
    for (const subject of exam.subjects ?? []) {
      const s = await payload.create({ collection: 'subjects', data: { subjectId: subject.id, exam: e.id, title: subject.title, shortTitle: subject.shortTitle, fullMarks: subject.fullMarks, questionCount: subject.questionCount, passPct: subject.passPct } })
      const topics = new Map<string, number>()
      for (const topic of subject.topics) {
        const t = await payload.create({ collection: 'topics', data: { topicId: topic.id, subject: s.id, title: topic.title } })
        topics.set(topic.id, t.id)
      }
      const pack = readSourcePack(REPO_ROOT, subject.pack)
      if (!pack) throw new Error(`missing source pack content${subject.pack}`)
      for (const q of pack.questions) {
        const topic = topics.get(q.topicId)
        if (topic === undefined) throw new Error(`${q.id}: unknown topic ${q.topicId}`)
        const fields = toCmsFields(q)
        await payload.create({
          collection: 'questions',
          data: { ...fields, stem: fields.stem as Question['stem'], table: fields.table as unknown as Question['table'], difficulty: 'medium', exam: e.id, subject: s.id, topic, source: 'original', status: 'draft', sample: true, reportedByUsers: 0 },
        })
      }
      console.log(`imported ${pack.questions.length} questions from content${subject.pack}`)
    }
  }
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await payload.destroy()
  // Wrangler's platform proxy (the D1 binding) keeps the process alive otherwise.
  process.exit()
}
