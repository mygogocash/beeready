import { QUESTION_REPORT_REVISIONS_PER_MS, type QuestionReportMessage } from '@beeready/shared'
import { REST_GET, REST_POST } from '@payloadcms/next/routes'
import type { MigrateUpArgs } from '@payloadcms/db-d1-sqlite'
import type { Migration } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ROLES } from '../src/access'
import { receiveQuestionReports } from '../src/lib/question-report-queue'
import { REPORT_MIGRATIONS, retireQuestionReports } from '../src/lib/question-report-retirement'
import { type CmsQuestion, promptToStem, toKeyedQuestion } from '../src/lib/packs'
import { down as removeReports, up as migrateReports } from '../src/migrations/20261212_032110_question_reports'
import { down as removeRevision, up as migrateRevision } from '../src/migrations/20261212_060111_question_report_revision'
import { migrations } from '../src/migrations'
import type { Question, User } from '../src/payload-types'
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
let refs: Pick<Question, 'exam' | 'subject' | 'topic'>
const anonymous = { overrideAccess: false as const }
const as = (user: User) => ({ user: { ...user, collection: 'users' as const }, ...anonymous })

async function makeQuestion(questionId: string) {
  return local.payload.create({
    collection: 'questions',
    depth: 1,
    data: {
      ...refs, questionId,
      stem: promptToStem(`โจทย์ทดสอบ ${questionId}`) as Question['stem'],
      choices: [{ text: 'ก', correct: true }, { text: 'ข', correct: false }],
      explanation: 'คำอธิบาย',
      difficulty: 'medium',
      status: 'draft',
    },
  })
}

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
  const exam = await local.payload.create({ collection: 'exams', data: { examId: 'test', title: 'ข้อสอบทดสอบ' } })
  const subject = await local.payload.create({
    collection: 'subjects',
    data: { exam: exam.id, subjectId: 'test', title: 'วิชาทดสอบ', shortTitle: 'ทดสอบ', fullMarks: 100, questionCount: 2, passPct: 60 },
  })
  const topic = await local.payload.create({
    collection: 'topics', data: { subject: subject.id, topicId: 'test', title: 'หัวข้อทดสอบ' },
  })
  refs = { exam: exam.id, subject: subject.id, topic: topic.id }
  await makeQuestion(report.questionId)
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
    const { docs: [record] } = await payload.find({ collection: 'question-reports', ...as(people.reviewer) })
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
    const other = await payload.find({ collection: 'question-reports', where: { questionId: { equals: 'later-import' } }, ...as(people.reviewer) })
    expect(other.docs[0]).toMatchObject({ questionRecord: null, reportCount: 1 })
  })

  it('orders same-timestamp submissions and replays without resetting triage', async () => {
    const { payload } = local
    const questionId = 'same-timestamp'
    const legacy = { ...report, questionId }
    await send(legacy).handling
    // Existing rows from before the migration have no stored revision.
    await local.d1.prepare('UPDATE question_reports SET submission_revision = NULL WHERE question_id = ?').bind(questionId).run()
    const { docs: [record] } = await payload.find({
      collection: 'question-reports', where: { questionId: { equals: questionId } }, ...as(people.reviewer),
    })
    await payload.update({ collection: 'question-reports', id: record.id, data: { status: 'fixed' }, ...as(people.editor) })

    const base = Date.parse(legacy.reportedAt) * QUESTION_REPORT_REVISIONS_PER_MS
    const first = { ...legacy, note: 'first', submissionRevision: base + 1 }
    const second = { ...first, note: 'second', submissionRevision: base + 2 }
    const read = () => payload.findByID({ collection: 'question-reports', id: record.id, ...as(people.reviewer) })
    await send(first).handling
    expect(await read()).toMatchObject({ note: first.note, status: 'fixed' })
    await send(second).handling
    const latest = await read()
    expect(latest).toMatchObject({ note: second.note, status: 'fixed', reportedAt: legacy.reportedAt, reportCount: 1 })

    for (const delivery of [second, first, legacy]) {
      const replay = send(delivery)
      await replay.handling
      expect(replay.ack).toHaveBeenCalledOnce()
    }
    expect(await read()).toEqual(latest)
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

  it('returns the count through Local and REST projections without exposing the unselected question ID', async () => {
    const { payload } = local
    const questionId = 'count-projection'
    await send({ ...report, questionId }).handling
    await send({ ...report, questionId, reporterHash: 'b'.repeat(64) }).handling
    const where = { questionId: { equals: questionId } }
    const select = { reportCount: true } as const
    const projected = await payload.find({ collection: 'question-reports', where, select, ...as(people.reviewer) })
    expect(projected.docs).toHaveLength(2)
    for (const row of projected.docs) {
      expect(row.reportCount).toBe(2)
      expect(row).not.toHaveProperty('questionId')
    }

    const login = await payload.login({ collection: 'users', data: { email: people.reviewer.email, password: 'local-test-password' } })
    const get = REST_GET(local.config)
    const response = await get(new Request(`http://localhost/api/question-reports?select[reportCount]=true&where[questionId][equals]=${questionId}`, {
      headers: { Authorization: `JWT ${login.token}` },
    }), { params: Promise.resolve({ slug: ['question-reports'] }) })
    expect(response.status).toBe(200)
    const body = await response.json() as { docs: { reportCount: number }[] }
    expect(body.docs).toHaveLength(2)
    for (const row of body.docs) {
      expect(row.reportCount).toBe(2)
      expect(row).not.toHaveProperty('questionId')
    }
  })

  it.each(['id', 'filter'] as const)('returns the remaining count from a projected delete by %s without exposing the question ID', async (mode) => {
    const { payload } = local
    const questionId = `count-delete-${mode}`
    await send({ ...report, questionId }).handling
    await send({ ...report, questionId, reporterHash: 'b'.repeat(64) }).handling
    const where = { questionId: { equals: questionId } }
    const { docs: [record] } = await payload.find({ collection: 'question-reports', where, limit: 1 })
    const options = { collection: 'question-reports', select: { reportCount: true }, ...as(people.admin) } as const
    const expected = { id: record.id, reportCount: 1 }
    if (mode === 'id') {
      expect(await payload.delete({ ...options, id: record.id })).toEqual(expected)
    } else {
      const deleted = await payload.delete({ ...options, where: { id: { equals: record.id } } })
      expect(deleted).toEqual({ docs: [expected], errors: [] })
    }
    expect((await payload.count({ collection: 'question-reports', where })).totalDocs).toBe(1)
  })

  it('links a queued report for a CMS question with a dotted ID', async () => {
    const { payload } = local
    const question = await makeQuestion('ana.extra')
    const exported = toKeyedQuestion(question as unknown as CmsQuestion)
    const queued = send({ ...report, questionId: exported.id })
    await queued.handling
    expect(queued.ack).toHaveBeenCalledOnce()
    const { docs: [record] } = await payload.find({
      collection: 'question-reports', where: { questionId: { equals: question.questionId } }, depth: 0,
    })
    expect(record).toMatchObject({ questionId: 'ana.extra', questionRecord: question.id })
  })

  it('suppresses replay and other pre-delete deliveries while giving fresh reports new IDs', async () => {
    const { payload } = local
    const questionId = 'delete-then-replay'
    const where = { questionId: { equals: questionId } }
    const earliest = { ...report, questionId, reportedAt: new Date(Date.now() - 2_000).toISOString() }
    const queued = { ...earliest, reportedAt: new Date(Date.now() - 1_000).toISOString() }
    await send(earliest).handling
    const { docs: [record] } = await payload.find({ collection: 'question-reports', where })
    await payload.delete({ collection: 'question-reports', id: record.id, ...as(people.admin) })

    for (const delivery of [earliest, queued]) {
      const replay = send(delivery)
      await replay.handling
      expect(replay.ack).toHaveBeenCalledOnce()
    }
    expect((await payload.count({ collection: 'question-reports', where })).totalDocs).toBe(0)

    const cutoff = await local.d1.prepare('SELECT deleted_at FROM question_report_deletions WHERE question_id = ?')
      .bind(questionId).first<string>('deleted_at')
    await send({ ...earliest, reportedAt: new Date(Date.parse(cutoff) + 1).toISOString() }).handling
    const { docs: [fresh] } = await payload.find({ collection: 'question-reports', where })
    expect(fresh.status).toBe('new')
    expect(fresh.id).not.toBe(record.id)
  })
})

// These run after the intake cases on the same D1: Payload's config can be built once per file.
describe('question report migrations', () => {
  const args = () => ({ db: (local.payload.db as unknown as { drizzle: MigrateUpArgs['db'] }).drizzle }) as MigrateUpArgs
  const rows = async (sql: string) => (await local.d1.prepare(sql).all()).results
  const snapshot = async () => ({
    reports: await rows('SELECT * FROM question_reports ORDER BY id'),
    cutoffs: await rows('SELECT * FROM question_report_deletions ORDER BY question_id, pack_version, reporter_hash'),
  })
  const blocked = /The question report inbox holds \d+ reports and \d+ deletion cutoffs/
  const inboxObjects = () => rows("SELECT type, name, sql FROM sqlite_schema WHERE tbl_name LIKE 'question_report%' ORDER BY name")

  it('refuses to roll back stored reports, triage, cutoffs or revisions', async () => {
    const { payload } = local
    const questionId = 'rollback'
    const base = Date.parse(report.reportedAt) * QUESTION_REPORT_REVISIONS_PER_MS
    const first = { ...report, questionId, note: 'first', submissionRevision: base + 1 }
    const second = { ...first, note: 'second', submissionRevision: base + 2 }
    await send(first).handling
    await send(second).handling
    const where = { questionId: { equals: questionId } }
    const { docs: [record] } = await payload.find({ collection: 'question-reports', where })
    await payload.update({ collection: 'question-reports', id: record.id, data: { status: 'fixed' } })
    const deleted = { ...report, questionId: 'rollback-deleted' }
    await send(deleted).handling
    await payload.delete({ collection: 'question-reports', where: { questionId: { equals: deleted.questionId } } })

    const before = await snapshot()
    expect(before.reports).toContainEqual(expect.objectContaining({
      question_id: questionId, note: 'second', status: 'fixed', submission_revision: base + 2,
    }))
    expect(before.cutoffs).toContainEqual(expect.objectContaining({ question_id: deleted.questionId }))
    await expect(removeRevision(args())).rejects.toThrow(/^\d+ question reports have a submission revision/)
    await expect(removeReports(args())).rejects.toThrow(blocked)
    expect(await snapshot()).toEqual(before)

    // Rolling forward adopts the retained column, so replays still lose to newer details and cutoffs.
    await migrateRevision(args())
    for (const delivery of [first, deleted]) {
      const replay = send(delivery)
      await replay.handling
      expect(replay.ack).toHaveBeenCalledOnce()
    }
    expect(await snapshot()).toEqual(before)
  })

  it('keeps intake fenced after a bulk discard, and removes the schema only once the cutoffs go too', async () => {
    const schema = await inboxObjects()
    const discarded = { ...report, questionId: 'discarded', submissionRevision: Date.parse(report.reportedAt) * QUESTION_REPORT_REVISIONS_PER_MS + 1 }
    await send(discarded).handling
    const reports = (await snapshot()).reports.length

    // Discarding reports (ADMIN.md) leaves a cutoff for each, so an earlier delivery stays discarded.
    await local.d1.prepare('DELETE FROM question_reports').run()
    expect((await snapshot()).cutoffs.length).toBeGreaterThanOrEqual(reports)
    const replay = send(discarded)
    await replay.handling
    expect(replay.ack).toHaveBeenCalledOnce()
    expect((await snapshot()).reports).toEqual([])
    await expect(removeReports(args())).rejects.toThrow(blocked)

    // Retiring the schema: once intake has stopped, the cutoffs go and the down migrations run.
    await local.d1.prepare('DELETE FROM question_report_deletions').run()
    await removeRevision(args())
    await removeReports(args())
    expect(await inboxObjects()).toEqual([])

    await migrateReports(args())
    await migrateRevision(args())
    expect(await inboxObjects()).toEqual(schema)
    const stored = send({ ...report, questionId: 'after-retire' })
    await stored.handling
    expect(stored.ack).toHaveBeenCalledOnce()
    expect((await snapshot()).reports).toEqual([expect.objectContaining({ question_id: 'after-retire', status: 'new' })])
    await local.d1.prepare('DELETE FROM question_reports').run()
    await local.d1.prepare('DELETE FROM question_report_deletions').run()
  })

  it('retires only the report migrations, and only from an empty inbox', async () => {
    const { payload } = local
    // Like a fresh environment, this D1 ran every migration in one batch, which migrate:down would roll back.
    const ledger = async () => (await payload.find({ collection: 'payload-migrations', limit: 0, sort: 'name' })).docs.map((row) => row.name)
    const applied = await ledger()
    expect(applied).toEqual(expect.arrayContaining(REPORT_MIGRATIONS))
    const schema = await inboxObjects()
    const questions = (await payload.count({ collection: 'questions' })).totalDocs
    await send({ ...report, questionId: 'retire' }).handling
    const stored = await snapshot()

    await expect(retireQuestionReports(payload)).rejects.toThrow(blocked)
    expect(await snapshot()).toEqual(stored)
    expect(await inboxObjects()).toEqual(schema)
    expect(await ledger()).toEqual(applied)

    await local.d1.prepare('DELETE FROM question_reports').run()
    await local.d1.prepare('DELETE FROM question_report_deletions').run()
    await retireQuestionReports(payload)
    expect(await inboxObjects()).toEqual([])
    expect(await ledger()).toEqual(applied.filter((name) => !REPORT_MIGRATIONS.includes(name)))
    // Earlier migrations keep their schema and data, such as questions.mock from 20261212_024414_question_mock.
    expect(await rows("SELECT name FROM pragma_table_info('questions') WHERE name = 'mock'")).toEqual([{ name: 'mock' }])
    expect((await payload.count({ collection: 'questions' })).totalDocs).toBe(questions)
    await retireQuestionReports(payload)

    await payload.db.migrate({ migrations: migrations as unknown as Migration[] })
    expect(await inboxObjects()).toEqual(schema)
    expect(await ledger()).toEqual(applied)
  })

  it('resumes report migrations and rejects an existing index with a different definition', async () => {
    const name = 'question_reports_status_idx'
    // Retry the original migration against the schema at that point in history (the inbox is empty).
    await removeRevision(args())
    try {
      await local.d1.prepare(`DROP INDEX ${name}`).run()
      await migrateReports(args())
      await migrateReports(args())

      await local.d1.prepare(`DROP INDEX ${name}`).run()
      await local.d1.prepare(`CREATE INDEX \`${name}\` ON \`question_reports\` (\`note\`)`).run()
      await expect(migrateReports(args())).rejects.toThrow(`Unexpected schema for ${name}`)
      await local.d1.prepare(`DROP INDEX ${name}`).run()
      await migrateReports(args())
    } finally {
      await migrateRevision(args())
      await migrateRevision(args())
    }
  })
})
