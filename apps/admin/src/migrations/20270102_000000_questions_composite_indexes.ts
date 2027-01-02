import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-d1-sqlite'

/**
 * Additive migration: composite and lookup indexes on `questions` for studio list/queue filters,
 * author drafts, mock-pack exports, and topic-filtered counts.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE INDEX IF NOT EXISTS \`questions_status_updated_at_idx\` ON \`questions\` (\`status\`, \`updated_at\`);`)
  await db.run(sql`CREATE INDEX IF NOT EXISTS \`questions_status_created_by_idx\` ON \`questions\` (\`status\`, \`created_by_id\`);`)
  await db.run(sql`CREATE INDEX IF NOT EXISTS \`questions_mock_idx\` ON \`questions\` (\`mock\`);`)
  await db.run(sql`CREATE INDEX IF NOT EXISTS \`questions_topic_status_idx\` ON \`questions\` (\`topic_id\`, \`status\`);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP INDEX IF EXISTS \`questions_topic_status_idx\`;`)
  await db.run(sql`DROP INDEX IF EXISTS \`questions_mock_idx\`;`)
  await db.run(sql`DROP INDEX IF EXISTS \`questions_status_created_by_idx\`;`)
  await db.run(sql`DROP INDEX IF EXISTS \`questions_status_updated_at_idx\`;`)
}
