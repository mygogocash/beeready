import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

/**
 * Short write locks for the studio's question saves and status moves (see claimQuestionLock in
 * collections/Questions.ts). Not a Payload collection: D1 has no transactions, so this table is
 * how one studio write keeps every other one out until its content and version are committed.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE IF NOT EXISTS \`question_locks\` (
  	\`question_id\` integer PRIMARY KEY NOT NULL,
  	\`token\` text NOT NULL,
  	\`expires_at\` integer NOT NULL
  );`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP TABLE IF EXISTS \`question_locks\`;`)
}
