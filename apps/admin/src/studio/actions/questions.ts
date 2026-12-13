'use server'
import { revalidatePath } from 'next/cache.js'

import { act, as } from '@/studio/server'
import { stemFromText } from '@/studio/stem'
import { STATUSES, type Status } from '@/studio/questions'

export type QuestionInput = {
  questionId: string
  stem: string
  passage: string
  table: string
  choices: { text: string; correct: boolean }[]
  explanation: string
  hint: string
  difficulty: 'easy' | 'medium' | 'hard'
  exam: number | null
  subject: number | null
  topic: number | null
  mock: string
  tags: string
  sample: boolean
}

function toData(input: QuestionInput) {
  let table: unknown = null
  if (input.table.trim()) {
    try {
      table = JSON.parse(input.table)
    } catch {
      throw new Error('The table is not valid JSON.')
    }
  }
  return {
    questionId: input.questionId.trim(),
    stem: stemFromText(input.stem),
    passage: input.passage.trim() || null,
    table,
    choices: input.choices.map((c) => ({ text: c.text, correct: c.correct })),
    explanation: input.explanation.trim() || null,
    hint: input.hint.trim() || null,
    difficulty: input.difficulty,
    exam: input.exam,
    subject: input.subject,
    topic: input.topic,
    mock: (input.mock || null) as never,
    tags: input.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .map((tag) => ({ tag })),
    sample: input.sample,
  }
}

/** Creates a draft, or saves a draft's content. Field access refuses content edits outside drafts. */
export async function saveQuestion(id: number | null, input: QuestionInput) {
  const result = await act(async (staff) => {
    const data = toData(input)
    const doc = id == null
      ? await staff.payload.create({ collection: 'questions', data: { ...data, status: 'draft' } as never, ...as(staff) })
      : await staff.payload.update({ collection: 'questions', id, data: data as never, ...as(staff) })
    return { id: doc.id }
  }, 'admin', 'editor')
  revalidatePath('/', 'layout')
  return result
}

/** A status move: send for review, approve, send back, unpublish. The collection hook decides. */
export async function moveQuestion(id: number, to: Status) {
  if (!STATUSES.includes(to)) return { ok: false, error: 'Unknown status.' }
  const result = await act(async (staff) => {
    await staff.payload.update({ collection: 'questions', id, data: { status: to }, ...as(staff) })
  })
  revalidatePath('/', 'layout')
  return result
}

export async function deleteQuestion(id: number) {
  const result = await act(async (staff) => {
    await staff.payload.delete({ collection: 'questions', id, ...as(staff) })
  }, 'admin')
  revalidatePath('/', 'layout')
  return result
}
