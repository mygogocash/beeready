import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { importPacks } from '../src/lib/pack-import'
import { countBySubject, importReviewBatch, parseReviewBatch } from '../src/lib/review-batch'
import { startLocalPayload, type LocalPayload } from './local-payload'

let local: LocalPayload
const question = {
  id: 'review-fixture-1',
  subjectId: 'analytic',
  topicId: 'analytic.data',
  difficulty: 'hard',
  prompt: 'Fixture prompt',
  passage: 'Fixture passage',
  table: { header: ['A', 'B'], rows: [['x', 'y']] },
  choices: ['Fixture A', 'Fixture B', 'Fixture C', 'Fixture D'],
  answerIndex: 2,
  explanation: 'Fixture explanation',
  status: 'published', // Workflow fields in a file have no effect.
}

beforeAll(async () => {
  local = await startLocalPayload('review-batch')
  await importPacks(local.payload)
}, 120_000)

afterAll(async () => { await local?.dispose() })

describe('review batch import', () => {
  it('validates the whole file before any writes', async () => {
    const { payload } = local
    for (const row of [
      { ...question, choices: ['A', 'B', 'C', ' C '] },
      { ...question, answerIndex: 4 },
      { ...question, explanation: ' ' },
      { ...question, table: { header: ['A', 'B'], rows: [['C']] } },
      { ...question, difficulty: 'expert' },
      { ...question, hint: ' ' },
      { ...question, prompt: 'Stray ** marker' },
      { ...question, prompt: ' Fixture prompt' },
    ]) {
      expect(() => parseReviewBatch([row])).toThrow('Invalid or duplicate question at row 1.')
    }
    const [parsed] = parseReviewBatch([{ ...question, hint: 'Fixture hint' }])
    expect(parsed).toMatchObject({ hint: 'Fixture hint', sample: true })
    expect(parsed).not.toHaveProperty('status')
    await expect(importReviewBatch(payload, [question, question])).rejects.toThrow(/duplicate/)
    await expect(importReviewBatch(payload, [{ ...question, topicId: 'english.grammar' }])).rejects.toThrow(/incompatible topic/)
    await expect(importReviewBatch(payload, [question])).rejects.toThrow(/Initialize the CMS/)
    expect((await payload.count({ collection: 'users' })).totalDocs).toBe(0)
    expect((await payload.count({ collection: 'questions' })).totalDocs).toBe(100)
  })

  it('creates questions through the editor workflow and preserves existing records and authors', async () => {
    const { payload } = local
    const admin = await payload.create({ collection: 'users', data: { email: 'admin@example.test', password: 'test password', role: 'admin' } })
    const history: string[] = []
    payload.collections.questions.config.hooks.afterChange.push(({ doc }) => { history.push(doc.status) })

    expect(await importReviewBatch(payload, [question])).toEqual({
      inReviewBySubject: { analytic: 1 }, preexistingQuestionsUnchanged: 100,
    })
    expect(history).toEqual(['draft', 'in-review'])
    const [doc] = (await payload.find({ collection: 'questions', depth: 1, where: { questionId: { equals: question.id } } })).docs
    expect(doc).toMatchObject({
      status: 'in-review', difficulty: 'hard', passage: question.passage, table: question.table,
      createdBy: { role: 'editor', name: 'BeeReady content (AI)' },
    })
    expect(doc!.choices.map((choice) => choice.correct)).toEqual([false, false, true, false])
    expect(doc!.explanation).toBe(question.explanation)
    await expect(importReviewBatch(payload, [question])).rejects.toThrow(/already exists/)
    expect((await payload.findByID({ collection: 'questions', id: doc!.id, depth: 1 })).updatedAt).toBe(doc!.updatedAt)
    expect((await payload.count({ collection: 'users' })).totalDocs).toBe(2)

    const author = doc!.createdBy
    if (!author || typeof author !== 'object') throw new Error('Question has no populated author')
    await expect(payload.update({
      collection: 'questions', id: doc!.id, data: { status: 'published' },
      user: { ...author, collection: 'users' }, overrideAccess: false,
    })).rejects.toThrow()
    await expect(payload.update({
      collection: 'questions', id: doc!.id, data: { status: 'published' },
      user: { ...admin, collection: 'users' }, overrideAccess: false,
    })).resolves.toMatchObject({ status: 'published' })
    const second = { ...question, id: 'review-fixture-2', prompt: 'Second **fixture** prompt', hint: 'Fixture hint' }
    expect(await importReviewBatch(payload, [second])).toMatchObject({
      inReviewBySubject: { analytic: 1 }, preexistingQuestionsUnchanged: 101,
    })
    const [stored] = (await payload.find({ collection: 'questions', depth: 0, where: { questionId: { equals: second.id } } })).docs
    expect(stored).toMatchObject({ status: 'in-review', hint: 'Fixture hint' })
    expect((await payload.count({ collection: 'users' })).totalDocs).toBe(2)
  })

  it('fails when a row changes between create and submit', async () => {
    const { payload } = local
    const hooks = payload.collections.questions.config.hooks.beforeChange
    const tamper = ({ data, originalDoc }: { data: Record<string, unknown>; originalDoc?: { questionId?: string } }) =>
      originalDoc?.questionId === 'review-fixture-3' && data.status === 'in-review' ? { ...data, explanation: 'Edited' } : data
    hooks.push(tamper as (typeof hooks)[number])
    try {
      await expect(importReviewBatch(payload, [{ ...question, id: 'review-fixture-3', prompt: 'Third fixture prompt' }]))
        .rejects.toThrow(/Could not verify the review status, author, catalog or content at row 1/)
      const [edited] = (await payload.find({ collection: 'questions', depth: 0, where: { questionId: { equals: 'review-fixture-3' } } })).docs
      expect(edited).toMatchObject({ status: 'in-review', explanation: 'Edited' })
    } finally {
      hooks.splice(hooks.indexOf(tamper as (typeof hooks)[number]), 1)
    }
  })

  it('counts subjects without reading inherited properties', () => {
    expect(countBySubject([{ subjectId: 'constructor' }, { subjectId: 'analytic' }, { subjectId: 'constructor' }]))
      .toEqual({ constructor: 2, analytic: 1 })
  })
})
