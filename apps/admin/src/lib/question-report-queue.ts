import { QUESTION_REPORT_REVISIONS_PER_MS, REPORT_REASONS, type QuestionReportMessage } from '@beeready/shared'

type ReportQueueEnv = { D1: D1Database; QUESTION_REPORTS_QUEUE_NAME: string }

function isReport(value: unknown): value is QuestionReportMessage {
  if (!value || typeof value !== 'object') return false
  const report = value as Record<string, unknown>
  const hasRevision = Object.hasOwn(report, 'submissionRevision')
  if (Object.keys(report).length !== (hasRevision ? 7 : 6)) return false
  return (
    // The producer already checks exact membership in a bundled pack.
    typeof report.questionId === 'string' && report.questionId.length > 0 &&
    typeof report.packVersion === 'number' && Number.isSafeInteger(report.packVersion) && report.packVersion >= 1 &&
    (REPORT_REASONS as readonly unknown[]).includes(report.reason) &&
    (report.note === null || (typeof report.note === 'string' && report.note.length <= 500)) &&
    typeof report.reportedAt === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(report.reportedAt) &&
    Number.isFinite(Date.parse(report.reportedAt)) &&
    typeof report.reporterHash === 'string' && /^[a-f0-9]{64}$/.test(report.reporterHash) &&
    (!hasRevision || (typeof report.submissionRevision === 'number' &&
      Number.isSafeInteger(report.submissionRevision) && report.submissionRevision > 0))
  )
}

// OpenNext's request context only exists for HTTP. Write the collection's D1 table
// directly so intake stays outside the Next HTTP router and needs no admin session.
const storeReport = `
  INSERT INTO question_reports
    (id, question_id, question_record_id, pack_version, reason, note, reported_at, reporter_hash, submission_revision, status, created_at, updated_at)
  SELECT ?1, ?2, (SELECT id FROM questions WHERE question_id = ?2), ?3, ?4, ?5, ?6, ?7, ?9, 'new', ?8, ?8
  WHERE NOT EXISTS (
    SELECT 1 FROM question_report_deletions
    WHERE question_id = ?2 AND pack_version = ?3 AND reporter_hash = ?7 AND deleted_at >= ?6
  )
  ON CONFLICT (question_id, pack_version, reporter_hash) DO UPDATE SET
    question_record_id = excluded.question_record_id,
    reason = excluded.reason, note = excluded.note,
    reported_at = excluded.reported_at, updated_at = excluded.updated_at,
    submission_revision = excluded.submission_revision
  WHERE excluded.submission_revision > coalesce(
    question_reports.submission_revision,
    (unixepoch(substr(question_reports.reported_at, 1, 19)) * 1000 +
      CAST(substr(question_reports.reported_at, 21, 3) AS INTEGER)) * ${QUESTION_REPORT_REVISIONS_PER_MS}
  )
`

export async function receiveQuestionReports(batch: MessageBatch<unknown>, env: ReportQueueEnv) {
  // The runtime authenticates producers via their queue capability.
  if (!env.QUESTION_REPORTS_QUEUE_NAME || batch.queue !== env.QUESTION_REPORTS_QUEUE_NAME) {
    throw new Error('Unexpected question report queue')
  }
  const insert = env.D1.prepare(storeReport)
  for (const message of batch.messages) {
    const report = message.body
    if (!isReport(report)) {
      console.warn('Invalid question report queue message')
      message.ack()
      continue
    }
    try {
      const receivedAt = new Date().toISOString()
      const revision = report.submissionRevision ?? Date.parse(report.reportedAt) * QUESTION_REPORT_REVISIONS_PER_MS
      await insert.bind(
        crypto.randomUUID(), report.questionId, report.packVersion, report.reason,
        report.note, report.reportedAt, report.reporterHash, receivedAt, revision,
      ).run()
      message.ack()
    } catch {
      console.error('Question report storage failed')
      message.retry()
    }
  }
}
