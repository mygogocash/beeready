'use server'
import { revalidatePath } from 'next/cache.js'

import { act, as } from '@/studio/server'
import { stemFromText, stemIsPlain } from '@/studio/stem'
import { STATUSES, type Status } from '@/studio/questions'
import { EXPECT_VERSION_CONTEXT, REQUIRE_DRAFT_CONTEXT, lockQuestionForDelete, releaseQuestionLock } from '@/collections/Questions'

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

export type QuestionField = keyof QuestionInput
const FIELDS = new Set<string>(['questionId', 'stem', 'passage', 'table', 'choices', 'explanation', 'hint', 'difficulty', 'exam', 'subject', 'topic', 'mock', 'tags', 'sample'])

function toData(input: QuestionInput) {
  let table: unknown = null
  if (input.table.trim()) {
    try {
      table = JSON.parse(input.table)
    } catch {
      throw new Error('ตารางไม่ใช่ JSON ที่ถูกต้อง')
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

/**
 * Creates a draft, or saves a draft's content. An update writes only the fields the user changed
 * (`changed`), so a stem or tags the studio cannot show exactly are left as stored, and it is
 * refused when the question is no longer a draft or changed after `version` (the one on screen).
 */
export async function saveQuestion(id: number | null, input: QuestionInput, changed: QuestionField[] = [], version: string | null = null) {
  const result = await act(async (staff) => {
    const data = toData(input)
    if (id == null) {
      const doc = await staff.payload.create({ collection: 'questions', data: { ...data, status: 'draft' } as never, ...as(staff) })
      return { id: doc.id, version: doc.updatedAt }
    }
    const keys = changed.filter((k) => FIELDS.has(k))
    const partial = Object.fromEntries(keys.map((k) => [k, data[k]]))
    if (typeof version !== 'string' || !version) throw new Error('โหลดหน้าใหม่แล้วลองอีกครั้ง')
    if (keys.includes('stem')) {
      // The studio cannot show this stem exactly (formatting, or literal **), so it never rewrites it.
      const stored = await staff.payload.findByID({ collection: 'questions', id, depth: 0, ...as(staff) })
      if (!stemIsPlain(stored.stem)) throw new Error('โจทย์นี้มีรูปแบบพิเศษ แก้ในหน้า /admin แบบเดิม')
    }
    const context: Record<string, unknown> = { [REQUIRE_DRAFT_CONTEXT]: true, [EXPECT_VERSION_CONTEXT]: version }
    try {
      // The lock is held until after Payload has read the saved question back, so the version
      // returned here is the one this save wrote.
      const doc = await staff.payload.update({ collection: 'questions', id, data: partial as never, context, ...as(staff) })
      return { id: doc.id, version: doc.updatedAt }
    } finally {
      await releaseQuestionLock(staff.payload, context)
    }
  }, 'admin', 'editor')
  const targetId = result.ok && result.data?.id != null ? result.data.id : id
  revalidatePath('/')
  revalidatePath('/questions')
  revalidatePath('/review')
  if (targetId != null) revalidatePath(`/questions/${targetId}`)
  return result
}

/**
 * A status move: send for review, approve, send back, unpublish. The collection hook decides who
 * may, and refuses it when the question changed after `version` (the revision on the user's screen).
 */
export async function moveQuestion(id: number, to: Status, version: string) {
  if (!STATUSES.includes(to)) return { ok: false, error: 'ไม่รู้จักสถานะนี้' }
  if (typeof version !== 'string' || !version) return { ok: false, error: 'โหลดหน้าใหม่แล้วลองอีกครั้ง' }
  const result = await act(async (staff) => {
    const context: Record<string, unknown> = { [EXPECT_VERSION_CONTEXT]: version }
    try {
      const doc = await staff.payload.update({ collection: 'questions', id, data: { status: to }, context, ...as(staff) })
      return { version: doc.updatedAt }
    } finally {
      await releaseQuestionLock(staff.payload, context)
    }
  })
  revalidatePath('/')
  revalidatePath('/questions')
  revalidatePath('/review')
  revalidatePath(`/questions/${id}`)
  return result
}

/** Deletes the question on screen: matched by id, question id AND the version shown, so a stale page never deletes another (or a newer revision). */
export async function deleteQuestion(id: number, questionId: string, version: string) {
  const result = await act(async (staff) => {
    // Holds the question's lock, so no studio save or move on it is between its check and its write.
    const context: Record<string, unknown> = {}
    try {
      await lockQuestionForDelete(staff.payload, context, id)
      const res = await staff.payload.delete({ collection: 'questions', where: { and: [{ id: { equals: id } }, { questionId: { equals: questionId } }, { updatedAt: { equals: version } }] }, ...as(staff) })
      if (res.errors.length) throw new Error(String(res.errors[0].message))
      if (res.docs.length !== 1) throw new Error('ข้อนี้ถูกแก้ไปแล้ว โหลดหน้าใหม่แล้วลองอีกครั้ง')
    } finally {
      await releaseQuestionLock(staff.payload, context)
    }
  }, 'admin')
  revalidatePath('/')
  revalidatePath('/questions')
  revalidatePath('/review')
  revalidatePath(`/questions/${id}`)
  return result
}
