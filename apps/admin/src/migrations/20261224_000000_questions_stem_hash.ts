import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-d1-sqlite'

/**
 * Additive migration:
 * - Add nullable `stem_hash` column on `questions` for indexed SHA-256 duplicate-stem detection.
 * - Add indexes on `questions.status` and `questions.stem_hash`.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`questions\` ADD COLUMN \`stem_hash\` text;`)
  await db.run(sql`CREATE INDEX IF NOT EXISTS \`questions_status_idx\` ON \`questions\` (\`status\`);`)
  await db.run(sql`CREATE INDEX IF NOT EXISTS \`questions_stem_hash_idx\` ON \`questions\` (\`stem_hash\`);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP INDEX IF EXISTS \`questions_stem_hash_idx\`;`)
  await db.run(sql`DROP INDEX IF EXISTS \`questions_status_idx\`;`)
  await db.run(sql`ALTER TABLE \`questions\` DROP COLUMN \`stem_hash\`;`)
}
