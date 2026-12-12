import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { anonymous } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';

import { anonymousBase, googleProvider, lineProvider, sharedOptions } from './auth-options';
import * as schema from './db/schema';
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
          await moveProgress(deps.db ?? env.DB, deps.progress, anonymousUser.user.id, newUser.user.id);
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
  db: D1Database,
  ns: DurableObjectNamespace<UserProgress>,
  fromUserId: string,
  toUserId: string,
  /**
   * The server time the import counts with (its weeks). By default the time just after the guest's
   * snapshot, so the weeks include every set the snapshot holds.
   */
  nowMs?: number,
): Promise<{ attemptsAdded: number }> {
  if (fromUserId === toUserId) return { attemptsAdded: 0 };
  const from = ns.getByName(fromUserId);
  const to = ns.getByName(toUserId);
  // Deletion (or an earlier link) already retired this source: there is nothing left to move.
  const exportForMove = () =>
    from.exportForMove(toUserId).catch((error: unknown) => {
      if (isUserDeleted(error)) return null;
      throw error;
    });
  let move = await exportForMove();
  if (move && 'error' in move && move.pending) {
    const { to, token } = move.pending;
    const imported = await ns.getByName(to).settleMove(fromUserId, token);
    await from.endMove(token, imported);
    move = await exportForMove();
  }
  if (!move) return { attemptsAdded: 0 };
  if ('error' in move) throw new Error('this guest is already being moved to an account');
  const { token, dump } = move;
  // Not the time the sign-in started: a set the guest finished just after Monday 00:00, before the
  // snapshot, must move with its week (the import charges its day and transfers only its weeks).
  const at = nowMs ?? Date.now();
  const owner = dump.ranking?.movedTo;
  let result: { attemptsAdded: number };
  try {
    const imported = await to.importData(dump, at, toUserId, { guestId: fromUserId, token });
    if (imported.cancelled) throw new Error('guest move was cancelled');
    result = imported;
    if (dump.ranking && owner && owner !== toUserId) {
      // The guest's weekly XP belongs to the account an earlier move went to: what the guest
      // earned since goes there too (only what it has not had), before the guest is erased. Only
      // the XP: that account's name stays its own (one it cleared is not brought back by a sign-in
      // with another account); its first move already offered it the guest's name.
      const ranking = { ...dump.ranking, displayName: null };
      await ns.getByName(owner).importData({ version: 1, profile: null, attempts: [], reports: [], ranking }, at, owner);
    }
  } catch (e) {
    // Resolve the claim at the destination because the reply can be lost after it commits.
    const imported = await to.settleMove(fromUserId, token).catch(() => null);
    await from.endMove(token, imported).catch(() => {});
    throw e;
  }
  // The import took longer than the fence: the guest may have saved more since the snapshot, so it
  // is not erased and the sign-in fails. Signing in again copies what was saved since: attempts are
  // keyed by ID, and the weekly XP the guest earned since is added (see mergeRanking). The weekly
  // XP stays with this first account: a sign-in with another one copies the progress there and
  // the newer weekly XP here.
  if (!(await from.finishMove(token, toUserId))) throw new Error('guest move took too long; the guest was kept');
  // Then the guest's identity goes (D1), and its object keeps only a tombstone (retireLinkedGuest).
  await retireLinkedGuest(db, ns, fromUserId);
  console.log(JSON.stringify({ event: 'guest_progress_moved', attempts: dump.attempts.length, added: result.attemptsAdded }));
  return result;
}
