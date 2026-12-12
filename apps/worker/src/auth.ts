import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { anonymous } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';

import { anonymousBase, googleProvider, lineProvider, sharedOptions } from './auth-options';
import * as schema from './db/schema';
import { relinkContactMessages } from './contact';
import { type Env, googleEnabled, lineEnabled } from './env';
import { isUserDeleted, type UserProgress } from './progress-do';
import { retireLinkedGuest } from './user-deletion';

export interface AuthDeps {
  /** D1 binding to use (e.g. a counting proxy); defaults to env.DB. */
  db?: D1Database;
  /** UserProgress namespace (ctx.exports.UserProgress), needed to move a guest's progress. */
  progress?: DurableObjectNamespace<UserProgress>;
}

export function createAuth(env: Env, deps: AuthDeps = {}) {
  const socialProviders: NonNullable<BetterAuthOptions['socialProviders']> = {};
  if (googleEnabled(env)) socialProviders.google = googleProvider(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET!);
  if (lineEnabled(env)) socialProviders.line = lineProvider(env.LINE_CHANNEL_ID, env.LINE_CHANNEL_SECRET!);

  return betterAuth({
    ...sharedOptions,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(drizzle(deps.db ?? env.DB, { schema }), {
      provider: 'sqlite',
      schema,
      // D1 has no interactive transactions; Better Auth runs the steps sequentially.
      transaction: false,
    }),
    socialProviders,
    plugins: [
      anonymous({
        ...anonymousBase,
        // Move the guest's progress, then retire their identity with a durable purge entry.
        disableDeleteAnonymousUser: true,
        onLinkAccount: async ({ anonymousUser, newUser }) => {
          if (newUser.user.isAnonymous || newUser.user.id === anonymousUser.user.id) return;
          if (!deps.progress) throw new Error('UserProgress namespace missing: cannot move guest progress');
          const db = deps.db ?? env.DB;
          const fromUserId = anonymousUser.user.id;
          const toUserId = newUser.user.id;
          // Keep the guest's progress intact if the contact update needs to be retried.
          if (!(await relinkContactMessages(db, fromUserId, toUserId))) {
            throw new Error('Could not reassign guest contact messages');
          }
          await moveProgress(db, deps.progress, fromUserId, toUserId);
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * Copies a guest's Durable Object into the target user's object (union of attempts, profile kept
 * if the target already has one), then erases the guest's object. Idempotent: attempts are keyed
 * by ID, so a retry after a partial failure does not double-count.
 */
export async function moveProgress(
  db: D1Database,
  ns: DurableObjectNamespace<UserProgress>,
  fromUserId: string,
  toUserId: string,
): Promise<{ attemptsAdded: number }> {
  if (fromUserId === toUserId) return { attemptsAdded: 0 };
  const from = ns.getByName(fromUserId);
  const to = ns.getByName(toUserId);
  const dump = await from.exportData().catch((error: unknown) => {
    // Deletion (or an earlier link) already retired this source.
    if (isUserDeleted(error)) return null;
    throw error;
  });
  if (!dump) return { attemptsAdded: 0 };
  const result = await to.importData(dump);
  await retireLinkedGuest(db, ns, fromUserId);
  console.log(JSON.stringify({ event: 'guest_progress_moved', attempts: dump.attempts.length, added: result.attemptsAdded }));
  return result;
}
