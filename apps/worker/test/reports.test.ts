import type { QuestionReportMessage } from '@beeready/shared'
import { env, exports } from 'cloudflare:workers'
import { createExecutionContext } from 'cloudflare:test'
import { describe, expect, it, vi } from 'vitest'
import { questionPackVersions } from '../src/content'
import worker from '../src/index'
import { ORIGIN, practicePacks, signInGuest, userProgress } from './helpers'

const currentVersion = practicePacks.find((pack) => pack.questions.some((q) => q.id === 'ana-001'))!.version

describe('report delivery', () => {
  async function setup() {
    const client = await signInGuest()
    const user = await client.me()
    const send = vi.fn<Queue<QuestionReportMessage>['send']>().mockResolvedValue({
      metadata: { metrics: { backlogCount: 1, backlogBytes: 0 } },
    })
    const report = (body: Record<string, unknown>) => {
      const ctx = Object.assign(createExecutionContext(), { exports })
      return worker.fetch(new Request(`${ORIGIN}/api/reports`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'content-type': 'application/json',
          cookie: [...client.cookies].map(([key, value]) => `${key}=${value}`).join('; '),
        },
        body: JSON.stringify({ questionId: 'ana-001', reason: 'unclear', ...body }),
      }), { ...env, QUESTION_REPORTS: { ...env.QUESTION_REPORTS, send } }, ctx)
    }
    return { user, send, report }
  }

  it('sends each accepted submission once, with the shown pack version and a pseudonymous reporter', async () => {
    const { user, send, report } = await setup()
    const start = Date.now()
    expect((await report({ packVersion: 1, note: 'รายละเอียด' })).status).toBe(201)
    const [message] = send.mock.calls[0]!
    expect(send).toHaveBeenCalledExactlyOnceWith({
      questionId: 'ana-001',
      packVersion: 1,
      reason: 'unclear',
      note: 'รายละเอียด',
      reportedAt: expect.any(String),
      reporterHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      submissionRevision: expect.any(Number),
    })
    expect(Date.parse(message.reportedAt)).toBeGreaterThanOrEqual(start)
    expect(Date.parse(message.reportedAt)).toBeLessThanOrEqual(Date.now())
    expect(JSON.stringify(message)).not.toContain(user.id)
    expect((await userProgress(user.id).exportData()).reports).toHaveLength(1)

    expect((await report({ packVersion: 1, reason: 'typo' })).status).toBe(200)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]![0]).toMatchObject({ reporterHash: message.reporterHash, reason: 'typo', note: null })
    expect(send.mock.calls[1]![0].submissionRevision).toBeGreaterThan(message.submissionRevision!)
  })

  it('allocates increasing revisions when accepted reports have the same timestamp', async () => {
    const { user } = await setup()
    const progress = userProgress(user.id)
    const createdAt = Date.now()
    const report = { id: crypto.randomUUID(), questionId: 'ana-001', reason: 'unclear', note: null, createdAt }
    const first = await progress.addReport(report)
    const second = await progress.addReport({ ...report, id: crypto.randomUUID(), reason: 'typo' })
    expect(first.status).toBe('created')
    expect(second.status).toBe('updated')
    if (first.status === 'limited' || second.status === 'limited') throw new Error('Both reports should be accepted')
    expect(second.submissionRevision).toBe(first.submissionRevision + 1)
  })

  it('rejects invalid versions and leaves the DO record available for retry when the queue is unavailable', async () => {
    const { user, send, report } = await setup()
    expect((await report({ packVersion: currentVersion + 1 })).status).toBe(400)
    expect(send).not.toHaveBeenCalled()

    send.mockRejectedValueOnce(new Error('queue unavailable'))
    expect((await report({})).status).toBe(503)
    expect((await userProgress(user.id).exportData()).reports).toHaveLength(1)
    expect((await report({})).status).toBe(200)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]![0]).toMatchObject({ packVersion: currentVersion })
  })

  it('bounds queue work for repeated submissions of the same question', async () => {
    const { send, report } = await setup()
    for (let i = 0; i < 30; i++) expect((await report({})).ok).toBe(true)
    const limited = await report({})
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBe('60')
    expect(send).toHaveBeenCalledTimes(30)
  })

  it('preserves a bundled question ID with a period in the queue message', async () => {
    const { send, report } = await setup()
    const lookup = vi.spyOn(questionPackVersions, 'get').mockReturnValueOnce(currentVersion)
    try {
      expect((await report({ questionId: 'ana.extra' })).status).toBe(201)
      expect(lookup).toHaveBeenCalledWith('ana.extra')
      expect(send.mock.calls[0]![0].questionId).toBe('ana.extra')
    } finally {
      lookup.mockRestore()
    }
  })
})
