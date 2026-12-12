import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-d1-sqlite'

const objects = [
  ['question_reports', `CREATE TABLE \`question_reports\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`question_id\` text NOT NULL,
    \`status\` text DEFAULT 'new' NOT NULL,
    \`question_record_id\` integer,
    \`pack_version\` numeric NOT NULL,
    \`reason\` text NOT NULL,
    \`note\` text,
    \`reported_at\` text NOT NULL,
    \`reporter_hash\` text NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    FOREIGN KEY (\`question_record_id\`) REFERENCES \`questions\`(\`id\`) ON UPDATE no action ON DELETE set null
  )`],
  ['question_report_deletions', `CREATE TABLE \`question_report_deletions\` (
    \`question_id\` text NOT NULL,
    \`pack_version\` integer NOT NULL,
    \`reporter_hash\` text NOT NULL,
    \`deleted_at\` text NOT NULL,
    PRIMARY KEY(\`question_id\`, \`pack_version\`, \`reporter_hash\`)
  )`],
  ['question_reports_question_id_idx', 'CREATE INDEX \`question_reports_question_id_idx\` ON \`question_reports\` (\`question_id\`)'],
  ['question_reports_status_idx', 'CREATE INDEX \`question_reports_status_idx\` ON \`question_reports\` (\`status\`)'],
  ['question_reports_question_record_idx', 'CREATE INDEX \`question_reports_question_record_idx\` ON \`question_reports\` (\`question_record_id\`)'],
  ['question_reports_reported_at_idx', 'CREATE INDEX \`question_reports_reported_at_idx\` ON \`question_reports\` (\`reported_at\`)'],
  ['question_reports_updated_at_idx', 'CREATE INDEX \`question_reports_updated_at_idx\` ON \`question_reports\` (\`updated_at\`)'],
  ['question_reports_created_at_idx', 'CREATE INDEX \`question_reports_created_at_idx\` ON \`question_reports\` (\`created_at\`)'],
  ['questionId_packVersion_reporterHash_idx', 'CREATE UNIQUE INDEX \`questionId_packVersion_reporterHash_idx\` ON \`question_reports\` (\`question_id\`, \`pack_version\`, \`reporter_hash\`)'],
  // SQLite writes this cutoff atomically with Payload's single or bulk delete.
  ['question_reports_record_deletion', `CREATE TRIGGER question_reports_record_deletion
    AFTER DELETE ON question_reports
    BEGIN
      INSERT INTO question_report_deletions (question_id, pack_version, reporter_hash, deleted_at)
      VALUES (OLD.question_id, OLD.pack_version, OLD.reporter_hash, max(OLD.reported_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))
      ON CONFLICT (question_id, pack_version, reporter_hash) DO UPDATE SET
        deleted_at = max(question_report_deletions.deleted_at, excluded.deleted_at);
    END`],
] as const

// SQLite stores the CREATE statement without IF NOT EXISTS. Whitespace is
// immaterial for these definitions and their string literals contain no spaces.
const normalize = (statement: string) => statement.replace(/\s+/g, ' ').trim()

export async function up({ db }: MigrateUpArgs): Promise<void> {
  for (const [name, statement] of objects) {
    await db.run(sql.raw(statement.replace(/^CREATE (TABLE|(?:UNIQUE )?INDEX|TRIGGER) /, 'CREATE $1 IF NOT EXISTS ')))
    const actual = await db.get<{ sql: string }>(sql`SELECT sql FROM sqlite_schema WHERE name = ${name}`)
    if (!actual || normalize(actual.sql) !== normalize(statement)) {
      throw new Error(`Unexpected schema for ${name}`)
    }
  }
}

const storedRows = async (db: MigrateDownArgs['db'], table: 'question_reports' | 'question_report_deletions') => {
  if (!(await db.get(sql`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ${table}`))) return 0
  return (await db.get<{ n: number }>(sql.raw(`SELECT COUNT(*) AS n FROM ${table}`)))?.n ?? 0
}

// Rolling back the admin does not need this: earlier versions ignore these tables. Dropping them
// would lose reports, triage decisions and the cutoffs that keep deleted reports from returning,
// so drop them only once the inbox has been deliberately discarded (ADMIN.md).
export async function down({ db }: MigrateDownArgs): Promise<void> {
  const reports = await storedRows(db, 'question_reports')
  const cutoffs = await storedRows(db, 'question_report_deletions')
  if (reports || cutoffs) {
    throw new Error(
      `The question report inbox holds ${reports} reports and ${cutoffs} deletion cutoffs. Roll back the admin ` +
        'without migrating down, or discard the inbox first (ADMIN.md, "Discarding the inbox").',
    )
  }
  await db.run(sql`DROP TABLE IF EXISTS question_reports;`)
  await db.run(sql`DROP TABLE IF EXISTS question_report_deletions;`)
}
