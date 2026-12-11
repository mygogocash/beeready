import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import { toPack, validateQuestions } from '../src/lib/packs'
const question = { questionId: 'q1', stem: { root: { children: [{ type: 'paragraph', children: [{ text: 'คำถาม' }] }] } }, choices: [{ text: 'ใช่', correct: true }, { text: 'ไม่', correct: false }], explanation: 'เหตุผล', subject: { subjectId: 'math' }, topic: { topicId: 'math.x' } }
describe('question pack conversion', () => {
 it('rejects missing explanation and incorrect answer counts', () => { expect(validateQuestions([{ ...question, explanation: '', choices: [] }])).toHaveLength(3) })
 it('exports in the existing QuestionPack format', async () => {
  const pack = toPack({ id: 'test', version: 1, examId: 'exam', title: 'test', kind: 'subject', subjectId: 'math' }, [question])
  const source = JSON.parse(await readFile(new URL('../../app/public/packs/ocsc-a/analytic.v1.json', import.meta.url), 'utf8'))
  expect(Object.keys(pack)).toEqual(Object.keys(source))
  expect(pack.questions[0]).toMatchObject({ id: 'q1', prompt: 'คำถาม', choices: ['ใช่', 'ไม่'], answerIndex: 0, sample: true })
 })
})

describe('sample pack import/export round trip', () => {
 it('preserves every existing pack question and pack shape', async () => {
  for (const path of ['analytic','civil','english','mock-1']) {
   const source = JSON.parse(await readFile(new URL(`../../app/public/packs/ocsc-a/${path}.v1.json`, import.meta.url), 'utf8'))
   const imported = source.questions.map((q: any) => {
    const parts = q.prompt.split(/(\*\*.+?\*\*)/g).filter(Boolean)
    return { questionId: q.id, stem: { root: { children: [{ type: 'paragraph', children: parts.map((text: string) => ({ text: text.replaceAll('**',''), format: text.startsWith('**') ? 1 : 0 })) }] } }, choices: q.choices.map((text: string, i: number) => ({ text, correct: i === q.answerIndex })), explanation: q.explanation, hint: q.hint, subject: { subjectId: q.subjectId }, topic: { topicId: q.topicId }, difficulty: 'medium', passage: q.passage, table: q.table, sample: q.sample }
   })
   const output = toPack({ id: source.id, version: source.version, examId: source.examId, title: source.title, kind: source.kind, subjectId: source.subjectId, timeLimitSec: source.timeLimitSec }, imported)
   expect(output).toEqual(source)
  }
 })
})
