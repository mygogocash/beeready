import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { anonymous } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';

import { anonymousBase, googleProvider, lineProvider, sharedOptions } from './auth-options';
import * as schema from './db/schema';
import { type Env, googleEnabled, lineEnabled } from './env';
import type { UserProgress } from './progress-do';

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
        // A guest signed in with Google (or later LINE): move everything they practised to the
        // signed-in user before the plugin deletes the guest user from D1.
        onLinkAccount: async ({ anonymousUser, newUser }) => {
          if (!deps.progress) throw new Error('UserProgress namespace missing: cannot move guest progress');
          await moveProgress(deps.progress, anonymousUser.user.id, newUser.user.id);
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * Copies a guest's Durable Object into the target user's object (union of attempts, profile kept
 * if the target already has one), then erases the guest's object. Idempotent: attempts are keyed
 * by ID, so a retry after a partial failure does not double-count. The guest's weekly-league XP
 * moves too: its board rows are removed and the XP is added to the target's (see importData).
 * The guest's object refuses writes (and a second move) from the snapshot on (exportForMove), so
 * an attempt sent by another tab meanwhile is refused and sent again by the app, not accepted and
 * then erased; it is erased only while that fence still stands (finishMove).
 */
export async function moveProgress(
  ns: DurableObjectNamespace<UserProgress>,
  fromUserId: string,
  toUserId: string,
): Promise<{ attemptsAdded: number }> {
  if (fromUserId === toUserId) return { attemptsAdded: 0 };
  const from = ns.getByName(fromUserId);
  const to = ns.getByName(toUserId);
  const move = await from.exportForMove(toUserId);
  if ('error' in move) throw new Error('this guest is already being moved to an account');
  const { token, dump } = move;
  let result: { attemptsAdded: number };
  try {
    result = await to.importData(dump, Date.now(), toUserId);
  } catch (e) {
    // The guest stays a guest: lift this move's fence and its claim on the weekly XP.
    await from.endMove(token).catch(() => {});
    throw e;
  }
  // The import took longer than the fence: the guest may have saved more since the snapshot, so it
  // is not erased and the sign-in fails. Signing in again copies what was saved since: attempts are
  // keyed by ID, and the weekly XP the guest earned since is added (see mergeRanking). The weekly
  // XP stays with this first account: a sign-in with another one copies the progress only.
  if (!(await from.finishMove(token))) throw new Error('guest move took too long; the guest was kept');
  console.log(JSON.stringify({ event: 'guest_progress_moved', attempts: dump.attempts.length, added: result.attemptsAdded }));
  return result;
}
