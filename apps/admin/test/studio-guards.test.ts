import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { EXPECT_VERSION_CONTEXT, REQUIRE_DRAFT_CONTEXT } from '../src/collections/Questions'
import { importPacks } from '../src/lib/pack-import'
import { stemFromText } from '../src/studio/stem'
import { startLocalPayload, type LocalPayload } from './local-payload'

let local: LocalPayload

beforeAll(async () => {
  local = await startLocalPayload('studio-guards')
  await importPacks(local.payload)
}, 120_000)

afterAll(async () => { await local?.dispose() })

describe('studio write guards on questions', () => {
  it('refuses a move made against an older revision, and a content save once the question left draft', async () => {
    const { payload } = local
    // The first user becomes an admin, so create the admin before the editor and reviewer.
    const admin = await payload.create({ collection: 'users', data: { email: 'admin@example.test', password: 'test password', role: 'admin' } })
    const editor = await payload.create({ collection: 'users', data: { email: 'editor@example.test', password: 'test password', role: 'editor' } })
    expect(editor.role).toBe('editor')
    const reviewer = await payload.create({ collection: 'users', data: { email: 'reviewer@example.test', password: 'test password', role: 'reviewer' } })
    const as = (user: typeof editor) => ({ user, overrideAccess: false as const })
    const { docs: [sample] } = await payload.find({ collection: 'questions', limit: 1, depth: 0 })

    const draft = await payload.create({
      collection: 'questions',
      data: {
        questionId: 'guard-1',
        stem: stemFromText('First version'),
        choices: [{ text: 'A', correct: true }, { text: 'B', correct: false }],
        explanation: 'Because.',
        difficulty: 'easy',
        exam: sample.exam,
        subject: sample.subject,
        topic: sample.topic,
        status: 'draft',
      } as never,
      ...as(editor),
    })
    const seen = draft.updatedAt

    // The writer saves a new version after the reviewer's screen was loaded.
    await new Promise((r) => setTimeout(r, 5))
    const sent = await payload.update({ collection: 'questions', id: draft.id, data: { status: 'in-review' }, context: { [EXPECT_VERSION_CONTEXT]: seen }, ...as(editor) })
    expect(sent.status).toBe('in-review')

    // An approval based on the earlier revision is refused; one based on the current one works.
    await expect(
      payload.update({ collection: 'questions', id: draft.id, data: { status: 'published' }, context: { [EXPECT_VERSION_CONTEXT]: seen }, ...as(reviewer) }),
    ).rejects.toThrow(/changed after you opened it/)
    const ok = await payload.update({ collection: 'questions', id: draft.id, data: { status: 'published' }, context: { [EXPECT_VERSION_CONTEXT]: sent.updatedAt }, ...as(reviewer) })
    expect(ok.status).toBe('published')

    // A studio content save on a question that is no longer a draft is refused, not silently ignored.
    await expect(
      payload.update({ collection: 'questions', id: draft.id, data: { explanation: 'Changed' }, context: { [REQUIRE_DRAFT_CONTEXT]: true, [EXPECT_VERSION_CONTEXT]: ok.updatedAt }, ...as(admin) }),
    ).rejects.toThrow(/no longer a draft/)
    expect((await payload.findByID({ collection: 'questions', id: draft.id })).explanation).toBe('Because.')
  })

  it('lets only one of two writes made against the same version through', async () => {
    const { payload } = local
    const editor = (await payload.find({ collection: 'users', where: { email: { equals: 'editor@example.test' } } })).docs[0]
    const as = { user: editor, overrideAccess: false as const }
    const { docs: [sample] } = await payload.find({ collection: 'questions', limit: 1, depth: 0, where: { questionId: { not_equals: 'guard-1' } } })
    const draft = await payload.create({
      collection: 'questions',
      data: { questionId: 'guard-2', stem: stemFromText('Race'), choices: [{ text: 'A', correct: true }, { text: 'B', correct: false }], explanation: 'E', difficulty: 'easy', exam: sample.exam, subject: sample.subject, topic: sample.topic, status: 'draft' } as never,
      ...as,
    })
    const results = await Promise.allSettled([
      payload.update({ collection: 'questions', id: draft.id, data: { explanation: 'First' }, context: { [REQUIRE_DRAFT_CONTEXT]: true, [EXPECT_VERSION_CONTEXT]: draft.updatedAt }, ...as }),
      payload.update({ collection: 'questions', id: draft.id, data: { status: 'in-review' }, context: { [EXPECT_VERSION_CONTEXT]: draft.updatedAt }, ...as }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })
})
