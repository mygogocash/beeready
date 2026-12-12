import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-d1-sqlite'

const revisionColumn = sql`
  SELECT type, "notnull" AS required FROM pragma_table_info('question_reports') WHERE name = 'submission_revision'
`

export async function up({ db }: MigrateUpArgs): Promise<void> {
  const column = await db.get<{ type: string; required: number }>(revisionColumn)
  if (!column) {
    await db.run(sql`ALTER TABLE question_reports ADD COLUMN submission_revision numeric`)
  } else if (column.type.toLowerCase() !== 'numeric' || column.required !== 0) {
    throw new Error('Unexpected schema for question_reports.submission_revision')
  }
}

// Intake orders submissions by these revisions, so a dropped revision would let an older
// replay replace newer details. Drop the column only when no report has one (ADMIN.md).
export async function down({ db }: MigrateDownArgs): Promise<void> {
  if (!(await db.get(revisionColumn))) return
  const stored = await db.get<{ n: number }>(
    sql`SELECT COUNT(*) AS n FROM question_reports WHERE submission_revision IS NOT NULL`,
  )
  if (stored?.n) {
    throw new Error(
      `${stored.n} question reports have a submission revision. Roll back the admin without migrating down, ` +
        'or retire report intake first (ADMIN.md, "Retiring the inbox schema").',
    )
  }
  await db.run(sql`ALTER TABLE question_reports DROP COLUMN submission_revision`)
}
