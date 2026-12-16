import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`lessons\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`lesson_id\` text NOT NULL,
  	\`status\` text DEFAULT 'draft' NOT NULL,
  	\`doc\` text NOT NULL,
  	\`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	\`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`lessons_lesson_id_idx\` ON \`lessons\` (\`lesson_id\`);`)
  await db.run(sql`CREATE INDEX \`lessons_status_idx\` ON \`lessons\` (\`status\`);`)
  await db.run(sql`CREATE INDEX \`lessons_updated_at_idx\` ON \`lessons\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`lessons_created_at_idx\` ON \`lessons\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`practice_sets\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`set_id\` text NOT NULL,
  	\`title\` text NOT NULL,
  	\`status\` text DEFAULT 'draft' NOT NULL,
  	\`question_ids\` text NOT NULL,
  	\`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	\`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`practice_sets_set_id_idx\` ON \`practice_sets\` (\`set_id\`);`)
  await db.run(sql`CREATE INDEX \`practice_sets_status_idx\` ON \`practice_sets\` (\`status\`);`)
  await db.run(sql`CREATE INDEX \`practice_sets_updated_at_idx\` ON \`practice_sets\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`practice_sets_created_at_idx\` ON \`practice_sets\` (\`created_at\`);`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` ADD \`lessons_id\` integer REFERENCES lessons(id);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_lessons_id_idx\` ON \`payload_locked_documents_rels\` (\`lessons_id\`);`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` ADD \`practice_sets_id\` integer REFERENCES practice_sets(id);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_practice_sets_id_idx\` ON \`payload_locked_documents_rels\` (\`practice_sets_id\`);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP TABLE \`practice_sets\`;`)
  await db.run(sql`DROP TABLE \`lessons\`;`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` DROP COLUMN \`practice_sets_id\`;`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` DROP COLUMN \`lessons_id\`;`)
}
