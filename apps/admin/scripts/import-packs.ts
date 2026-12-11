import { readFile } from 'node:fs/promises'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import type { Question } from '../src/payload-types'
const payload = await getPayload({ config })
const catalog = JSON.parse(await readFile(new URL('../../app/public/packs/catalog.v1.json', import.meta.url), 'utf8'))
const ids = new Map<string, number>()
for (const exam of catalog.exams) {
 const e = await payload.create({ collection: 'exams', data: { examId: exam.id, title: exam.title, subtitle: exam.subtitle, available: exam.available, realMinutes: exam.realMinutes, realQuestionCount: exam.realQuestionCount } })
 ids.set(exam.id, Number(e.id))
 for (const subject of exam.subjects ?? []) {
  const s = await payload.create({ collection: 'subjects', data: { subjectId: subject.id, exam: e.id, title: subject.title, shortTitle: subject.shortTitle, fullMarks: subject.fullMarks, questionCount: subject.questionCount, passPct: subject.passPct } })
  ids.set(subject.id, Number(s.id))
  for (const topic of subject.topics) {
   const t = await payload.create({ collection: 'topics', data: { topicId: topic.id, subject: s.id, title: topic.title } }); ids.set(topic.id, Number(t.id))
  }
  const pack = JSON.parse(await readFile(new URL(`../../app/public${subject.pack}`, import.meta.url), 'utf8'))
  for (const q of pack.questions) {
   const words = q.prompt.split(/(\*\*.+?\*\*)/g).filter(Boolean)
   const children = words.map((word: string) => ({ type: 'text', version: 1, text: word.replaceAll('**',''), format: word.startsWith('**') ? 1 : 0, detail: 0, mode: 'normal', style: '', }) )
   const stem = { root: { type: 'root', version: 1, direction: 'ltr', format: '', indent: 0, children: [{ type: 'paragraph', version: 1, direction: 'ltr', format: '', indent: 0, textFormat: 0, textStyle: '', children }] } } as Question['stem']
   await payload.create({ collection: 'questions', data: { questionId: q.id, stem, passage: q.passage, table: q.table, choices: q.choices.map((text: string, i: number) => ({ text, correct: i === q.answerIndex })), explanation: q.explanation, hint: q.hint, difficulty: 'medium', exam: ids.get(exam.id)!, subject: ids.get(subject.id)!, topic: ids.get(q.topicId)!, source: 'original', status: 'draft', sample: true, reportedByUsers: 0 } })
  }
 }
}
await payload.destroy()
