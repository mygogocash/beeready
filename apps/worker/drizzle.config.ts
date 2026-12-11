import { defineConfig } from 'drizzle-kit';

// drizzle-kit only generates SQL here. Migrations are applied by Wrangler
// (`wrangler d1 migrations apply`), which reads the .sql files in ./migrations and
// records applied ones in the d1_migrations table.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './migrations',
});
