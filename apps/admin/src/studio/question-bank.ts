/**
 * The real question texts as learners see them (content/kru/questions), with the เฉลย rows
 * (แนวคิด, วิธีทำ, คำนวณ) that the CMS records do not hold yet.
 */
import analysis from '../../../../content/kru/questions/a-analysis.json'
import english from '../../../../content/kru/questions/a-english.json'
import teacher from '../../../../content/kru/questions/a-teacher.json'

export type BankQuestion = {
  id: string
  subjectId: string
  topicId: string
  prompt: string
  passage?: string
  choices: string[]
  answerIndex: number
  explanation?: string
  steps?: string[]
  calc?: string[]
}

const list = [analysis, english, teacher].flatMap((f) => (Array.isArray(f) ? f : ((f as { questions?: unknown[] }).questions ?? []))) as BankQuestion[]
const byId = new Map(list.map((q) => [q.id, q]))
export const bankQuestion = (id: string) => byId.get(id)
export const bankQuestions = () => list
