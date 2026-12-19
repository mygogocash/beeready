import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

import type { KeyedQuestion, QuestionTable } from '@beeready/shared'
import type { Payload } from 'payload'

import { lexicalText, promptToStem, toCmsFields, toKeyedQuestion } from './packs'
import type { Question } from '../payload-types'

const editorEmail = 'content-editor@beeready.invalid'
type BatchQuestion = Omit<KeyedQuestion, 'difficulty'> & { difficulty: Question['difficulty'] }
type WithId = { id: number }
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const nonBlank = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(nonBlank)
const relationshipId = (value: number | WithId) => typeof value === 'number' ? value : value.id

function questionTable(value: unknown): value is QuestionTable {
  return record(value) && strings(value.header) && value.header.length > 0 &&
    (value.caption === undefined || nonBlank(value.caption)) &&
    Array.isArray(value.rows) && value.rows.length > 0 &&
    value.rows.every((row) => strings(row) && row.length === (value.header as string[]).length)
}

export class ReviewBatchError extends Error {}

export function parseReviewBatch(input: unknown): BatchQuestion[] {
  if (!Array.isArray(input) || input.length === 0) throw new ReviewBatchError('Expected a non-empty JSON array of questions.')
  const ids = new Set<string>()
  return input.map((row: unknown, index) => {
    if (!record(row)) throw new ReviewBatchError(`Invalid question at row ${index + 1}.`)
    const { id, subjectId, topicId, prompt, choices, answerIndex, explanation, difficulty, passage, table, hint } = row
    if (!nonBlank(id) || !/^[a-z0-9][a-z0-9.-]*$/.test(id) || ids.has(id) ||
        !nonBlank(subjectId) || !nonBlank(topicId) || !nonBlank(prompt) || !nonBlank(explanation) ||
        // The prompt must survive the rich-text stem unchanged (no stray ** or edge spaces).
        lexicalText(promptToStem(prompt)).trim() !== prompt ||
        !strings(choices) || choices.length !== 4 || new Set(choices.map((c) => c.trim())).size !== 4 ||
        typeof answerIndex !== 'number' || !Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex > 3 ||
        (difficulty !== 'easy' && difficulty !== 'medium' && difficulty !== 'hard') ||
        (passage !== undefined && !nonBlank(passage)) || (table !== undefined && !questionTable(table)) ||
        (hint !== undefined && !nonBlank(hint))) {
      throw new ReviewBatchError(`Invalid or duplicate question at row ${index + 1}.`)
    }
    ids.add(id)
    return {
      id, subjectId, topicId, prompt, choices, answerIndex, explanation, difficulty, sample: true,
      ...(typeof passage === 'string' ? { passage } : {}),
      ...(questionTable(table) ? { table } : {}),
      ...(typeof hint === 'string' ? { hint } : {}),
    }
  })
}

export async function importReviewBatch(payload: Payload, input: unknown) {
  const batch = parseReviewBatch(input)
  const readQuestions = async () =>
    (await payload.find({ collection: 'questions', depth: 0, pagination: false, sort: 'id' })).docs
  const before = await readQuestions()
  const existingIds = new Set(before.map((q) => q.questionId))
  const { docs: subjects } = await payload.find({ collection: 'subjects', depth: 0, pagination: false })
  const { docs: topics } = await payload.find({ collection: 'topics', depth: 0, pagination: false })
  const references = batch.map((question, index) => {
    if (existingIds.has(question.id)) throw new ReviewBatchError(`Question at row ${index + 1} already exists.`)
    const subject = subjects.find((doc) => doc.subjectId === question.subjectId)
    const topic = topics.find((doc) => doc.topicId === question.topicId)
    if (!subject || !topic || relationshipId(topic.subject) !== subject.id) {
      throw new ReviewBatchError(`Unknown subject or incompatible topic at row ${index + 1}.`)
    }
    return { exam: relationshipId(subject.exam), subject: subject.id, topic: topic.id }
  })

  if ((await payload.count({ collection: 'users', where: { role: { equals: 'admin' } } })).totalDocs === 0) {
    throw new ReviewBatchError('Initialize the CMS with an admin before creating the content editor.')
  }
  const [existingEditor] = (await payload.find({
    collection: 'users', where: { email: { equals: editorEmail } }, depth: 0, limit: 1,
  })).docs
  if (existingEditor && existingEditor.role !== 'editor') {
    throw new ReviewBatchError('The dedicated content account must have the editor role.')
  }
  const editor = existingEditor ?? await payload.create({
    collection: 'users',
    data: { email: editorEmail, name: 'BeeReady content (AI)', password: randomBytes(48).toString('hex'), role: 'editor' },
  })
  const asEditor = { user: { ...editor, collection: 'users' as const }, overrideAccess: false, depth: 0 }

  for (const [index, { difficulty, ...question }] of batch.entries()) {
    try {
      const fields = toCmsFields(question)
      const draft = await payload.create({
        ...asEditor,
        collection: 'questions',
        data: {
          ...fields,
          ...references[index]!,
          stem: fields.stem as Question['stem'],
          table: fields.table as unknown as Question['table'],
          difficulty,
          status: 'draft',
        },
      })
      await payload.update({ ...asEditor, collection: 'questions', id: draft.id, data: { status: 'in-review' } })
    } catch {
      throw new ReviewBatchError(`Import stopped at row ${index + 1}. Check that row for a saved draft before continuing with unused IDs.`)
    }
  }

  const after = await readQuestions()
  if (!isDeepStrictEqual(after.filter((q) => existingIds.has(q.questionId)), before)) {
    throw new ReviewBatchError('The pre-import questions differ from the post-import snapshot.')
  }
  // Re-read the catalog so a topic moved to another subject during the run is caught.
  const { docs: topicsAfter } = await payload.find({ collection: 'topics', depth: 0, pagination: false })
  const topicSubject = new Map(topicsAfter.map((doc) => [doc.id, relationshipId(doc.subject)]))
  const byQuestionId = new Map(after.map((q) => [q.questionId, q]))
  for (const [index, { difficulty, ...expected }] of batch.entries()) {
    const imported = byQuestionId.get(expected.id)
    const { subject, topic } = references[index]!
    // The stored row must still be exactly what the file holds, so an edit between create and submit fails the run.
    if (imported?.status !== 'in-review' || imported.createdBy !== editor.id || imported.difficulty !== difficulty ||
        imported.subject !== subject || imported.topic !== topic || topicSubject.get(topic) !== subject ||
        !isDeepStrictEqual(toKeyedQuestion({ ...imported, subject: expected.subjectId, topic: expected.topicId }), expected)) {
      throw new ReviewBatchError(`Could not verify the review status, author, catalog or content at row ${index + 1}.`)
    }
  }
  return { inReviewBySubject: countBySubject(batch), preexistingQuestionsUnchanged: before.length }
}

/** Questions per subject id; a Map keeps ids such as "constructor" from reading inherited properties. */
export function countBySubject(rows: { subjectId: string }[]) {
  const counts = new Map<string, number>()
  for (const { subjectId } of rows) counts.set(subjectId, (counts.get(subjectId) ?? 0) + 1)
  return Object.fromEntries(counts)
}
