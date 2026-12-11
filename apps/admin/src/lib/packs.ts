import type { QuestionPack } from '@beeready/shared'
type CmsQuestion = { questionId: string; stem: any; choices: { text: string; correct: boolean }[]; explanation: string; hint?: string; difficulty?: string; topic: any; subject: any; passage?: string; table?: any; sample?: boolean }
export function lexicalText(node: any): string {
 if (!node) return ''
 if (typeof node === 'string') return node
 if (Array.isArray(node)) return node.map(lexicalText).join('')
 if (node.type === 'linebreak') return '\n'
 const own = typeof node.text === 'string' ? ((node.format ?? 0) & 1 ? `**${node.text}**` : node.text) : ''
 const children = lexicalText(node.children ?? node.root?.children)
 return own + children + (node.type === 'paragraph' ? '\n' : '')
}
export function findDuplicateStems(questions: CmsQuestion[]) {
 const seen = new Set<string>(), duplicateIds = new Set<string>()
 for (const q of questions) { const key = lexicalText(q.stem).trim().replace(/\s+/g,' ').toLocaleLowerCase('th'); if (seen.has(key)) duplicateIds.add(q.questionId); seen.add(key) }
 return [...duplicateIds]
}
export function validateQuestions(questions: CmsQuestion[]) {
 const errors: string[] = []
 for (const q of questions) {
  if (!lexicalText(q.stem).trim()) errors.push(`${q.questionId}: stem is required`)
  if (!q.choices || q.choices.length < 2) errors.push(`${q.questionId}: at least two choices are required`)
  if (q.choices?.filter(c => c.correct).length !== 1) errors.push(`${q.questionId}: exactly one choice must be correct`)
  if (!q.explanation?.trim()) errors.push(`${q.questionId}: explanation is required`)
 }
 return errors
}
export function toPack(meta: { id: string; version: number; examId: string; title: string; kind: 'subject'|'mock'; subjectId?: string; timeLimitSec?: number }, questions: CmsQuestion[]): QuestionPack {
 const errors = validateQuestions(questions)
 if (errors.length) throw new Error(errors.join('\n'))
 return { ...meta, ...(meta.timeLimitSec === undefined ? {} : { timeLimitSec: meta.timeLimitSec }), sample: true, questions: questions.map(q => ({ ...(q.passage ? { passage: q.passage } : {}), ...(q.table ? { table: q.table } : {}), id: q.questionId, subjectId: typeof q.subject === 'string' ? q.subject : q.subject.subjectId, topicId: typeof q.topic === 'string' ? q.topic : q.topic.topicId, prompt: lexicalText(q.stem).trim(), choices: q.choices.map(c => c.text), answerIndex: q.choices.findIndex(c => c.correct), explanation: q.explanation, ...(q.hint ? { hint: q.hint } : {}), sample: true })) }
}
