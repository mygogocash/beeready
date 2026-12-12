import type { MigrateDownArgs } from '@payloadcms/db-d1-sqlite'
import type { Payload } from 'payload'

import { down as dropInbox } from '../migrations/20261212_032110_question_reports'

/** The report migrations that retiring report intake removes from Payload's migration ledger. */
export const REPORT_MIGRATIONS = ['20261212_032110_question_reports', '20261212_060111_question_report_revision']

/**
 * Removes the report inbox schema and only its migrations (ADMIN.md, "Retiring the inbox schema").
 * Payload's migrate:down rolls back the whole latest batch, and an environment migrated in one run
 * has every admin migration in that batch.
 */
export async function retireQuestionReports(payload: Payload): Promise<void> {
  const db = (payload.db as unknown as { drizzle: MigrateDownArgs['db'] }).drizzle
  // Its guard throws before any DDL unless the inbox has no reports and no cutoffs, so nothing is
  // left half removed. Dropping the table also removes the revision column of the later migration.
  await dropInbox({ db, payload } as MigrateDownArgs)
  // After the tables, so a retry after a failure here finds nothing left to drop.
  await payload.delete({ collection: 'payload-migrations', where: { name: { in: REPORT_MIGRATIONS } } })
}
