import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { drizzle } from 'drizzle-orm/d1';

import { lineProvider, sharedOptions } from './auth-options';
import * as schema from './db/schema';
import type { Env } from './env';

export function createAuth(env: Env, db: D1Database = env.DB) {
  return betterAuth({
    ...sharedOptions,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(drizzle(db, { schema }), {
      provider: 'sqlite',
      schema,
      // D1 has no interactive transactions; Better Auth runs the steps sequentially.
      transaction: false,
    }),
    socialProviders: {
      line: lineProvider(env.LINE_CHANNEL_ID, env.LINE_CHANNEL_SECRET),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
