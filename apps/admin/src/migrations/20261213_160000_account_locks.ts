import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

/**
 * Short write locks on staff accounts (see lib/account-lock.ts). Not a Payload collection: D1 has
 * no transactions, so a studio account change holds this lock from its identity check to its
 * write, and every other change or delete of that account (studio, /admin or REST) waits for it.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE IF NOT EXISTS \`account_locks\` (
  	\`user_id\` integer PRIMARY KEY NOT NULL,
  	\`token\` text NOT NULL,
  	\`expires_at\` integer NOT NULL
  );`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP TABLE IF EXISTS \`account_locks\`;`)
}
