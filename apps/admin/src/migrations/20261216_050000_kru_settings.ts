import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`kru_settings\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`key\` text NOT NULL,
  	\`value\` text NOT NULL,
  	\`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	\`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`kru_settings_key_idx\` ON \`kru_settings\` (\`key\`);`)
  await db.run(sql`CREATE INDEX \`kru_settings_updated_at_idx\` ON \`kru_settings\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`kru_settings_created_at_idx\` ON \`kru_settings\` (\`created_at\`);`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` ADD \`kru_settings_id\` integer REFERENCES kru_settings(id);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_kru_settings_id_idx\` ON \`payload_locked_documents_rels\` (\`kru_settings_id\`);`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP TABLE \`kru_settings\`;`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` DROP COLUMN \`kru_settings_id\`;`)
}
