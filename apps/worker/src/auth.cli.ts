/**
 * Only used by `bun run auth:schema` (Better Auth CLI) to generate src/db/auth-schema.ts.
 * Not imported by the Worker.
 */
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';

import { lineProvider, sharedOptions } from './auth-options';

export const auth = betterAuth({
  ...sharedOptions,
  // The generator only reads the adapter's provider and the options; no DB connection is made.
  database: drizzleAdapter({} as never, { provider: 'sqlite' }),
  socialProviders: { line: lineProvider('cli', 'cli') },
});
