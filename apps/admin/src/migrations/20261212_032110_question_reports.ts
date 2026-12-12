import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`question_reports\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`question_id\` text NOT NULL,
    \`question_record_id\` integer,
    \`pack_version\` numeric NOT NULL,
    \`reason\` text NOT NULL,
    \`note\` text,
    \`reported_at\` text NOT NULL,
    \`reporter_hash\` text NOT NULL,
    \`status\` text DEFAULT 'new' NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    FOREIGN KEY (\`question_record_id\`) REFERENCES \`questions\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`question_reports_question_id_idx\` ON \`question_reports\` (\`question_id\`);`)
  await db.run(sql`CREATE INDEX \`question_reports_question_record_idx\` ON \`question_reports\` (\`question_record_id\`);`)
  await db.run(sql`CREATE INDEX \`question_reports_reported_at_idx\` ON \`question_reports\` (\`reported_at\`);`)
  await db.run(sql`CREATE INDEX \`question_reports_status_idx\` ON \`question_reports\` (\`status\`);`)
  await db.run(sql`CREATE INDEX \`question_reports_updated_at_idx\` ON \`question_reports\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`question_reports_created_at_idx\` ON \`question_reports\` (\`created_at\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`questionId_packVersion_reporterHash_idx\` ON \`question_reports\` (\`question_id\`,\`pack_version\`,\`reporter_hash\`);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP TABLE \`question_reports\`;`)
}
