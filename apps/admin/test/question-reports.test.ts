import type { QuestionReportMessage } from '@beeready/shared'
import { REST_POST } from '@payloadcms/next/routes'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ROLES } from '../src/access'
import { receiveQuestionReports } from '../src/lib/question-report-queue'
import { importPacks } from '../src/lib/pack-import'
import type { User } from '../src/payload-types'
import { type LocalPayload, startLocalPayload } from './local-payload'

const queue = 'beeready-question-reports-dev'
const report: QuestionReportMessage = {
  questionId: 'ana-001',
  packVersion: 2,
  reason: 'unclear',
  note: 'โจทย์อ่านยาก',
  reportedAt: '2026-12-12T02:00:00.000Z',
  reporterHash: 'a'.repeat(64),
}
let local: LocalPayload
let people: Record<string, User>
const anonymous = { overrideAccess: false as const }
const as = (user: User) => ({ user: { ...user, collection: 'users' as const }, ...anonymous })

function send(body: unknown, queueName = queue, D1 = local.d1) {
  const ack = vi.fn()
  const retry = vi.fn()
  const message: Message<unknown> = { id: 'message-1', timestamp: new Date(), attempts: 1, body, ack, retry }
  const batch: MessageBatch<unknown> = {
    queue: queueName, messages: [message], ackAll: vi.fn(), retryAll: vi.fn(),
    metadata: { metrics: { backlogCount: 1, backlogBytes: 0 } },
  }
  return { ack, retry, handling: receiveQuestionReports(batch, { D1, QUESTION_REPORTS_QUEUE_NAME: queue }) }
}

beforeAll(async () => {
  local = await startLocalPayload('question-reports')
  people = {}
  for (const role of ROLES) {
    people[role] = await local.payload.create({ collection: 'users', data: { email: `${role}@example.test`, password: 'local-test-password', role } })
  }
  await importPacks(local.payload)
}, 120_000)

afterAll(async () => local?.dispose())

describe('question report intake', () => {
  it('rejects HTTP creation and messages from a different queue', async () => {
    const post = REST_POST(local.config)
    const response = await post(new Request('http://localhost/api/question-reports', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report),
    }), { params: Promise.resolve({ slug: ['question-reports'] }) })
    expect(response.status).toBe(403)
    await expect(send(report, 'beeready-question-reports-staging').handling).rejects.toThrow('Unexpected question report queue')
    expect((await local.payload.count({ collection: 'question-reports' })).totalDocs).toBe(0)
  })

  it('stores valid messages, links the question, counts by question, and consolidates duplicate deliveries', async () => {
    const { payload } = local
    const first = send(report)
    await first.handling
    expect(first.ack).toHaveBeenCalledOnce()
    expect(first.retry).not.toHaveBeenCalled()
    const { docs: [record] } = await payload.find({ collection: 'question-reports' })
    expect(record).toMatchObject({ ...report, status: 'new', reportCount: 1, questionRecord: { questionId: 'ana-001' } })
    await payload.update({ collection: 'question-reports', id: record.id, data: { status: 'in-progress' }, ...as(people.editor) })
    const latest = { ...report, note: 'เพิ่มเติม', reportedAt: '2026-12-12T03:00:00.000Z' }
    await send(latest).handling
    await send(latest).handling
    await send(report).handling
    await send({ ...report, reporterHash: 'b'.repeat(64) }).handling
    await send({ ...report, questionId: 'later-import' }).handling
    const inbox = await payload.find({
      collection: 'question-reports', where: { questionId: { equals: 'ana-001' } }, ...as(people.reviewer),
    })
    expect(inbox.totalDocs).toBe(2)
    expect(inbox.docs.map((row) => row.reportCount)).toEqual([2, 2])
    expect(inbox.docs[0]).toMatchObject({ id: record.id, note: latest.note, status: 'in-progress', createdAt: record.createdAt })
    const other = await payload.find({ collection: 'question-reports', where: { questionId: { equals: 'later-import' } } })
    expect(other.docs[0]).toMatchObject({ questionRecord: null, reportCount: 1 })
  })

  it('drops malformed messages and retries storage failures', async () => {
    const malformed = send({ ...report, userId: 'unexpected' })
    await malformed.handling
    expect(malformed.ack).toHaveBeenCalledOnce()
    expect(malformed.retry).not.toHaveBeenCalled()

    const db = { prepare: () => ({ bind: () => ({ run: async () => { throw new Error('D1 unavailable') } }) }) }
    const failed = send(report, queue, db as unknown as D1Database)
    await failed.handling
    expect(failed.retry).toHaveBeenCalledOnce()
    expect(failed.ack).not.toHaveBeenCalled()
  })
})

describe('question report roles', () => {
  it.each(['admin', 'editor', 'reviewer'] as const)('%s can read and update only the status and cannot create', async (role) => {
    const { payload } = local
    const data = { ...report, questionId: `role-${role}`, status: 'new' as const }
    await send({ ...report, questionId: data.questionId }).handling
    const { docs: [row] } = await payload.find({ collection: 'question-reports', where: { questionId: { equals: data.questionId } }, ...as(people[role]) })
    await expect(payload.create({ collection: 'question-reports', data, ...as(people[role]) })).rejects.toThrow()
    const updated = await payload.update({
      collection: 'question-reports', id: row.id,
      data: { status: 'fixed', questionId: 'tampered', packVersion: 1, reporterHash: 'tampered', note: 'tampered' },
      ...as(people[role]),
    })
    expect(updated).toMatchObject({ ...data, status: 'fixed' })
    const deletion = payload.delete({ collection: 'question-reports', id: row.id, ...as(people[role]) })
    if (role === 'admin') await expect(deletion).resolves.toMatchObject({ id: row.id })
    else await expect(deletion).rejects.toThrow()
  })

  it.each([null, 'unrecognized'] as const)('denies read, update, and delete with role %s', async (role) => {
    const { payload } = local
    await send({ ...report, questionId: 'private-report' }).handling
    const { docs: [row] } = await payload.find({ collection: 'question-reports', where: { questionId: { equals: 'private-report' } } })
    const context = role ? as({ ...people.editor, role } as unknown as User) : anonymous
    await expect(payload.find({ collection: 'question-reports', ...context })).rejects.toThrow()
    await expect(payload.update({ collection: 'question-reports', id: row.id, data: { status: 'rejected' }, ...context })).rejects.toThrow()
    await expect(payload.delete({ collection: 'question-reports', id: row.id, ...context })).rejects.toThrow()
  })
})
