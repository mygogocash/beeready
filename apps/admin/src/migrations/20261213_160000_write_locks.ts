import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

/**
 * Short write locks on staff accounts and media (see lib/record-lock.ts). Not a Payload collection:
 * D1 has no transactions, so a studio action holds this lock from its record check to its write,
 * and every other change or delete of that record (studio, /admin or REST) waits for it.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE IF NOT EXISTS \`write_locks\` (
  	\`collection\` text NOT NULL,
  	\`doc_id\` integer NOT NULL,
  	\`token\` text NOT NULL,
  	\`expires_at\` integer NOT NULL,
  	PRIMARY KEY(\`collection\`, \`doc_id\`)
  );`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP TABLE IF EXISTS \`write_locks\`;`)
}
