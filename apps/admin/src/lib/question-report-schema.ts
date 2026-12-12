import { integer, primaryKey, sqliteTable, text } from '@payloadcms/db-d1-sqlite/drizzle/sqlite-core'

// The intake query and delete trigger share this table. It has no Payload API or admin view.
export const questionReportDeletions = sqliteTable('question_report_deletions', {
  questionId: text('question_id').notNull(),
  packVersion: integer('pack_version').notNull(),
  reporterHash: text('reporter_hash').notNull(),
  deletedAt: text('deleted_at').notNull(),
}, (table) => [primaryKey({ columns: [table.questionId, table.packVersion, table.reporterHash] })])
