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

export async function down({ db }: MigrateDownArgs): Promise<void> {
  if (await db.get(revisionColumn)) {
    await db.run(sql`ALTER TABLE question_reports DROP COLUMN submission_revision`)
  }
}
