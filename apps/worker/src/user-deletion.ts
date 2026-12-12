import type { UserProgress } from './progress-do';

/**
 * Deleting users and everything BeeReady keeps about them. One path, two callers:
 * - the guest clean-up (guest-cleanup.ts): guests inactive for 90 days, from the daily Cron Trigger;
 * - account deletion (deleteAccount below, POST /api/account/delete): a learner deletes their own
 *   account and data (PDPA right to erasure), as a guest or a Google user.
 *
 * Where a user's data lives:
 * - D1, Better Auth: `user`, `session` (devices, with IP address and user agent), `account`
 *   (sign-in methods such as Google, with their tokens). `verification` holds short-lived OAuth
 *   state keyed by the state value, not by user, and expires within minutes.
 * - D1, BeeReady: the tables in PER_USER_TABLES (none yet).
 * - The user's UserProgress Durable Object: profile, attempts, stats and question reports.
 * test/user-data.test.ts fails when a D1 table, a table of the progress object or a new Durable
 * Object class is not accounted for here (deleted, exported or explicitly not per-user).
 *
 * Shared Durable Objects that hold rows about many users (such as a weekly ranking board: user
 * ID, display name, XP) are not erased with the user's own object: remove the user's rows from
 * them in deleteAccount (see the note there).
 *
 * Crash safety: one D1 transaction queues the user IDs in `guest_purge` (the purge queue; both
 * callers use it despite the name) and deletes their D1 rows. The Durable Objects are erased
 * afterwards, and each queue row is removed once its object is erased. If anything stops after
 * the transaction, finishPurges() (the daily Cron Trigger, whatever the guest clean-up's dry-run
 * flag) erases the rest. Repeating any step is harmless.
 */

/**
 * BeeReady's own D1 tables with one row (or more) per user. Add every new per-user table here,
 * e.g. the weekly ranking's entries, so that account deletion and the guest clean-up delete its
 * rows in the same transaction as the user. Rows are matched on `column` = the user ID.
 */
export const PER_USER_TABLES: readonly { table: string; column: string }[] = [];

/** Better Auth tables with a user_id column; the user row itself is deleted last. */
const AUTH_USER_TABLES: readonly { table: string; column: string }[] = [
  { table: 'session', column: 'user_id' },
  { table: 'account', column: 'user_id' },
];

/**
 * Statements that delete every D1 row of the users whose IDs `idsSql` selects (a subquery or `?`
 * list, bound with `binds` in each statement). Run them in one db.batch() (one transaction). The
 * last statement deletes the user rows, so its `meta.changes` is the number of users deleted.
 * Sessions and accounts also go by ON DELETE CASCADE; deleting them here does not rely on it.
 */
export function deleteUsersStatements(db: D1Database, idsSql: string, binds: unknown[]): D1PreparedStatement[] {
  return [
    ...[...PER_USER_TABLES, ...AUTH_USER_TABLES].map(({ table, column }) =>
      db.prepare(`DELETE FROM ${table} WHERE ${column} IN (${idsSql})`).bind(...binds),
    ),
    db.prepare(`DELETE FROM user WHERE id IN (${idsSql})`).bind(...binds),
  ];
}

export interface EraseResult {
  /** Durable Objects erased (and unqueued). */
  erased: number;
  /** Erases that failed; their queue rows stay, and the next run retries them. */
  eraseFailed: number;
  /** Queue rows dropped because their user still exists (never erased). */
  skipped: number;
}

/**
 * Erases the Durable Objects of queued users that are gone from D1 (oldest first, at most `limit`),
 * then unqueues them. IDs in `failed` are skipped, and IDs whose erase fails are added to it, so a
 * run does not retry the same object over and over.
 */
export async function erasePending(
  db: D1Database,
  progress: DurableObjectNamespace<UserProgress>,
  opts: { limit: number; concurrency: number; failed: Set<string> },
): Promise<EraseResult> {
  // A queued user who still exists was never deleted (cannot happen, as queueing and deleting share
  // a transaction): unqueue without erasing, so a live user's progress is never touched.
  const dropped = await db.prepare(`DELETE FROM guest_purge WHERE user_id IN (SELECT id FROM user)`).run();
  const { results } = await db
    .prepare(`SELECT user_id FROM guest_purge WHERE user_id NOT IN (SELECT value FROM json_each(?)) ORDER BY queued_at LIMIT ?`)
    .bind(JSON.stringify([...opts.failed]), opts.limit)
    .all<{ user_id: string }>();
  const result = await eraseQueued(db, progress, results.map((r) => r.user_id), opts.concurrency);
  for (const id of result.failedIds) opts.failed.add(id);
  return { erased: result.erased, eraseFailed: result.failedIds.length, skipped: dropped.meta.changes ?? 0 };
}

/** Erases the objects of these queued (already deleted) users and unqueues the ones erased. */
async function eraseQueued(
  db: D1Database,
  progress: DurableObjectNamespace<UserProgress>,
  ids: string[],
  concurrency: number,
): Promise<{ erased: number; failedIds: string[] }> {
  const done: string[] = [];
  const failedIds: string[] = [];
  for (let i = 0; i < ids.length; i += concurrency) {
    const chunk = ids.slice(i, i + concurrency);
    const outcomes = await Promise.allSettled(chunk.map((id) => progress.getByName(id).erase()));
    outcomes.forEach((o, j) => (o.status === 'fulfilled' ? done : failedIds).push(chunk[j]!));
  }
  if (done.length > 0) {
    await db.prepare(`DELETE FROM guest_purge WHERE user_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(done)).run();
  }
  return { erased: done.length, failedIds };
}

/**
 * Finishes deletions that stopped after their D1 transaction (an account deletion whose erase
 * failed, a clean-up run that was cut short). Runs from the daily Cron Trigger before the guest
 * clean-up, and also when the clean-up is a dry run: these users are already gone from D1.
 */
export async function finishPurges(
  db: D1Database,
  progress: DurableObjectNamespace<UserProgress>,
  opts: { limit?: number; concurrency?: number } = {},
): Promise<EraseResult> {
  return erasePending(db, progress, { limit: opts.limit ?? 100, concurrency: opts.concurrency ?? 6, failed: new Set() });
}

/**
 * Deletes one user and all their data (account deletion). Idempotent: a repeat finds nothing left
 * in D1 and erases an already empty object. Crash-safe: the queue row is written in the same
 * transaction as the deletion, so if the erase fails or the Worker stops, finishPurges() erases the
 * object later. Returns whether the progress object was erased now.
 */
export async function deleteAccount(
  db: D1Database,
  progress: DurableObjectNamespace<UserProgress>,
  userId: string,
  now: number = Date.now(),
): Promise<{ usersDeleted: number; progressErased: boolean }> {
  const steps = await db.batch([
    db.prepare(`INSERT INTO guest_purge (user_id, queued_at) VALUES (?, ?) ON CONFLICT (user_id) DO NOTHING`).bind(userId, now),
    ...deleteUsersStatements(db, '?', [userId]),
  ]);
  const usersDeleted = steps[steps.length - 1]?.meta.changes ?? 0;
  // Hook for shared Durable Objects with per-user rows (the weekly ranking): remove this user's
  // rows here, before the progress object is erased, e.g. removeUser() on the current and previous
  // week boards. Guests deleted by the clean-up are inactive for 90 days, longer than any board is
  // kept, so only this path needs it.
  // Erase now rather than waiting for the daily job; one quick retry for a transient failure.
  let erased = (await eraseQueued(db, progress, [userId], 1)).erased;
  if (erased === 0) erased = (await eraseQueued(db, progress, [userId], 1)).erased;
  return { usersDeleted, progressErased: erased === 1 };
}
