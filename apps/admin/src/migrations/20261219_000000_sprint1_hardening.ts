import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-d1-sqlite'

/**
 * Sprint 1 hardening (additive):
 * - Track `last_edited_by_id` on `questions`, and `created_by_id` + `last_edited_by_id` on
 *   `lessons` and `practice_sets` (for anti-self-approval).
 * - Rebuild `payload_locked_documents_rels` so `lessons_id`, `practice_sets_id`, and
 *   `kru_settings_id` carry `ON DELETE CASCADE` (matching the original collections).
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`questions\` ADD \`last_edited_by_id\` integer REFERENCES users(id) ON UPDATE no action ON DELETE set null;`)
  await db.run(sql`CREATE INDEX \`questions_last_edited_by_idx\` ON \`questions\` (\`last_edited_by_id\`);`)

  await db.run(sql`ALTER TABLE \`lessons\` ADD \`created_by_id\` integer REFERENCES users(id) ON UPDATE no action ON DELETE set null;`)
  await db.run(sql`CREATE INDEX \`lessons_created_by_idx\` ON \`lessons\` (\`created_by_id\`);`)
  await db.run(sql`ALTER TABLE \`lessons\` ADD \`last_edited_by_id\` integer REFERENCES users(id) ON UPDATE no action ON DELETE set null;`)
  await db.run(sql`CREATE INDEX \`lessons_last_edited_by_idx\` ON \`lessons\` (\`last_edited_by_id\`);`)

  await db.run(sql`ALTER TABLE \`practice_sets\` ADD \`created_by_id\` integer REFERENCES users(id) ON UPDATE no action ON DELETE set null;`)
  await db.run(sql`CREATE INDEX \`practice_sets_created_by_idx\` ON \`practice_sets\` (\`created_by_id\`);`)
  await db.run(sql`ALTER TABLE \`practice_sets\` ADD \`last_edited_by_id\` integer REFERENCES users(id) ON UPDATE no action ON DELETE set null;`)
  await db.run(sql`CREATE INDEX \`practice_sets_last_edited_by_idx\` ON \`practice_sets\` (\`last_edited_by_id\`);`)

  await db.run(sql`PRAGMA foreign_keys=OFF;`)
  await db.run(sql`CREATE TABLE \`__new_payload_locked_documents_rels\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`order\` integer,
  	\`parent_id\` integer NOT NULL,
  	\`path\` text NOT NULL,
  	\`users_id\` integer,
  	\`exams_id\` integer,
  	\`subjects_id\` integer,
  	\`topics_id\` integer,
  	\`questions_id\` integer,
  	\`media_id\` integer,
  	\`lessons_id\` integer,
  	\`practice_sets_id\` integer,
  	\`kru_settings_id\` integer,
  	FOREIGN KEY (\`parent_id\`) REFERENCES \`payload_locked_documents\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`users_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`exams_id\`) REFERENCES \`exams\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`subjects_id\`) REFERENCES \`subjects\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`topics_id\`) REFERENCES \`topics\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`questions_id\`) REFERENCES \`questions\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`media_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`lessons_id\`) REFERENCES \`lessons\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`practice_sets_id\`) REFERENCES \`practice_sets\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`kru_settings_id\`) REFERENCES \`kru_settings\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );`)
  await db.run(sql`INSERT INTO \`__new_payload_locked_documents_rels\`("id", "order", "parent_id", "path", "users_id", "exams_id", "subjects_id", "topics_id", "questions_id", "media_id", "lessons_id", "practice_sets_id", "kru_settings_id") SELECT "id", "order", "parent_id", "path", "users_id", "exams_id", "subjects_id", "topics_id", "questions_id", "media_id", "lessons_id", "practice_sets_id", "kru_settings_id" FROM \`payload_locked_documents_rels\`;`)
  await db.run(sql`DROP TABLE \`payload_locked_documents_rels\`;`)
  await db.run(sql`ALTER TABLE \`__new_payload_locked_documents_rels\` RENAME TO \`payload_locked_documents_rels\`;`)
  await db.run(sql`PRAGMA foreign_keys=ON;`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_order_idx\` ON \`payload_locked_documents_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_parent_idx\` ON \`payload_locked_documents_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_path_idx\` ON \`payload_locked_documents_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_users_id_idx\` ON \`payload_locked_documents_rels\` (\`users_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_exams_id_idx\` ON \`payload_locked_documents_rels\` (\`exams_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_subjects_id_idx\` ON \`payload_locked_documents_rels\` (\`subjects_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_topics_id_idx\` ON \`payload_locked_documents_rels\` (\`topics_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_questions_id_idx\` ON \`payload_locked_documents_rels\` (\`questions_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_media_id_idx\` ON \`payload_locked_documents_rels\` (\`media_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_lessons_id_idx\` ON \`payload_locked_documents_rels\` (\`lessons_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_practice_sets_id_idx\` ON \`payload_locked_documents_rels\` (\`practice_sets_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_kru_settings_id_idx\` ON \`payload_locked_documents_rels\` (\`kru_settings_id\`);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // Drop indexes before dropping columns for SQLite rollback safety.
  await db.run(sql`DROP INDEX IF EXISTS \`practice_sets_last_edited_by_idx\`;`)
  await db.run(sql`DROP INDEX IF EXISTS \`practice_sets_created_by_idx\`;`)
  await db.run(sql`ALTER TABLE \`practice_sets\` DROP COLUMN \`last_edited_by_id\`;`)
  await db.run(sql`ALTER TABLE \`practice_sets\` DROP COLUMN \`created_by_id\`;`)

  await db.run(sql`DROP INDEX IF EXISTS \`lessons_last_edited_by_idx\`;`)
  await db.run(sql`DROP INDEX IF EXISTS \`lessons_created_by_idx\`;`)
  await db.run(sql`ALTER TABLE \`lessons\` DROP COLUMN \`last_edited_by_id\`;`)
  await db.run(sql`ALTER TABLE \`lessons\` DROP COLUMN \`created_by_id\`;`)

  await db.run(sql`DROP INDEX IF EXISTS \`questions_last_edited_by_idx\`;`)
  await db.run(sql`ALTER TABLE \`questions\` DROP COLUMN \`last_edited_by_id\`;`)

  await db.run(sql`PRAGMA foreign_keys=OFF;`)
  await db.run(sql`CREATE TABLE \`__old_payload_locked_documents_rels\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`order\` integer,
  	\`parent_id\` integer NOT NULL,
  	\`path\` text NOT NULL,
  	\`users_id\` integer,
  	\`exams_id\` integer,
  	\`subjects_id\` integer,
  	\`topics_id\` integer,
  	\`questions_id\` integer,
  	\`media_id\` integer,
  	\`lessons_id\` integer REFERENCES lessons(id),
  	\`practice_sets_id\` integer REFERENCES practice_sets(id),
  	\`kru_settings_id\` integer REFERENCES kru_settings(id),
  	FOREIGN KEY (\`parent_id\`) REFERENCES \`payload_locked_documents\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`users_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`exams_id\`) REFERENCES \`exams\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`subjects_id\`) REFERENCES \`subjects\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`topics_id\`) REFERENCES \`topics\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`questions_id\`) REFERENCES \`questions\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`media_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );`)
  await db.run(sql`INSERT INTO \`__old_payload_locked_documents_rels\`("id", "order", "parent_id", "path", "users_id", "exams_id", "subjects_id", "topics_id", "questions_id", "media_id", "lessons_id", "practice_sets_id", "kru_settings_id") SELECT "id", "order", "parent_id", "path", "users_id", "exams_id", "subjects_id", "topics_id", "questions_id", "media_id", "lessons_id", "practice_sets_id", "kru_settings_id" FROM \`payload_locked_documents_rels\`;`)
  await db.run(sql`DROP TABLE \`payload_locked_documents_rels\`;`)
  await db.run(sql`ALTER TABLE \`__old_payload_locked_documents_rels\` RENAME TO \`payload_locked_documents_rels\`;`)
  await db.run(sql`PRAGMA foreign_keys=ON;`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_order_idx\` ON \`payload_locked_documents_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_parent_idx\` ON \`payload_locked_documents_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_path_idx\` ON \`payload_locked_documents_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_users_id_idx\` ON \`payload_locked_documents_rels\` (\`users_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_exams_id_idx\` ON \`payload_locked_documents_rels\` (\`exams_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_subjects_id_idx\` ON \`payload_locked_documents_rels\` (\`subjects_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_topics_id_idx\` ON \`payload_locked_documents_rels\` (\`topics_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_questions_id_idx\` ON \`payload_locked_documents_rels\` (\`questions_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_media_id_idx\` ON \`payload_locked_documents_rels\` (\`media_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_lessons_id_idx\` ON \`payload_locked_documents_rels\` (\`lessons_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_practice_sets_id_idx\` ON \`payload_locked_documents_rels\` (\`practice_sets_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_kru_settings_id_idx\` ON \`payload_locked_documents_rels\` (\`kru_settings_id\`);`)
}
