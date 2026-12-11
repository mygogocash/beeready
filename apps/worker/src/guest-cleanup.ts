import { anonymousBase } from './auth-options';
import type { UserProgress } from './progress-do';

/**
 * Deletes guests (Better Auth anonymous users) who have not used BeeReady for 90 days: their D1
 * rows (user, sessions) and their UserProgress Durable Object. Runs from the daily Cron Trigger.
 *
 * Who counts as an inactive guest (all of it, checked again in the same transaction that deletes):
 * - user.is_anonymous = 1 and the email is on the guest domain (temp-<id>@guest.beeready.invalid);
 * - the user has no `account` row at all. Guests never get one; anybody signed in with Google or
 *   LINE (or any later provider) has one, so they are never touched;
 * - user.updated_at and every session's updated_at are older than the cutoff. Better Auth renews a
 *   session (updated_at) when it is used and more than a day old, and every API call checks the
 *   session, so a guest who opened the app in the last 89 days has a newer session.
 *
 * A guest who signs in with Google gets a *new* user: Better Auth's anonymous plugin moves the
 * guest's progress to it (auth.ts onLinkAccount), then deletes the guest user itself. This job only
 * ever erases the Durable Object of a user ID it deleted from D1, so the new user's object is never
 * touched, and a guest linked while the job runs has no row left to delete.
 *
 * Crash safety and idempotence: each batch is one D1 transaction that copies the selected IDs into
 * `guest_purge` and deletes those users (sessions go with them). The Durable Objects are erased
 * afterwards and each `guest_purge` row is removed once its object is erased, so if a run stops
 * halfway, the next run erases the rest first. Running it twice deletes nothing twice.
 *
 * Logs are counts only, never IDs or emails.
 */

export const GUEST_INACTIVE_DAYS = 90;
const DAY_MS = 86_400_000;

export interface GuestCleanupOptions {
  /** Count what would be deleted; delete and erase nothing. */
  dryRun: boolean;
  /** Clock, for tests. */
  now?: number;
  /** Users deleted per D1 transaction. */
  batchSize?: number;
  /**
   * Batches per run. Every deleted guest costs one Durable Object call, and an invocation has a
   * subrequest budget (1,000), so a run stops at batchSize x maxBatches and the next day continues.
   */
  maxBatches?: number;
  /** Durable Object erases in flight at once. */
  eraseConcurrency?: number;
  /** Test hook: runs after each batch is deleted from D1, before its objects are erased. */
  afterBatch?: (batch: number) => Promise<void>;
}

export interface GuestCleanupResult {
  dryRun: boolean;
  /** Inactive guests found at the start of the run. */
  candidates: number;
  /** Guests deleted from D1 by this run. */
  deleted: number;
  /** Durable Objects erased by this run (this run's deletions plus earlier runs' leftovers). */
  erased: number;
  /** Erases that failed; their rows stay in guest_purge and the next run retries them. */
  eraseFailed: number;
  /** guest_purge rows dropped because their user still exists (never erased). */
  skipped: number;
  batches: number;
  /** True when the run stopped at maxBatches with candidates left. */
  more: boolean;
}

const GUEST_EMAIL_PATTERN = `temp-%@${anonymousBase.emailDomainName}`;

/** SQL condition on `u` (the user table) for an inactive guest; binds the cutoff twice. */
const INACTIVE_GUEST = `
  u.is_anonymous = 1
  AND u.email LIKE '${GUEST_EMAIL_PATTERN}'
  AND u.updated_at < ?
  AND NOT EXISTS (SELECT 1 FROM account a WHERE a.user_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM session s WHERE s.user_id = u.id AND s.updated_at >= ?)`;

export async function cleanupGuests(
  db: D1Database,
  progress: DurableObjectNamespace<UserProgress>,
  opts: GuestCleanupOptions,
): Promise<GuestCleanupResult> {
  const now = opts.now ?? Date.now();
  const cutoff = now - GUEST_INACTIVE_DAYS * DAY_MS;
  const batchSize = opts.batchSize ?? 100;
  const maxBatches = opts.maxBatches ?? 5;
  const concurrency = opts.eraseConcurrency ?? 6;

  const candidates = await countInactiveGuests(db, cutoff);
  const result: GuestCleanupResult = {
    dryRun: opts.dryRun,
    candidates,
    deleted: 0,
    erased: 0,
    eraseFailed: 0,
    skipped: 0,
    batches: 0,
    more: false,
  };
  if (opts.dryRun) return result;

  // Objects whose erase failed in this run are not retried until the next run.
  const failed = new Set<string>();
  const erase = () => erasePending(db, progress, { limit: batchSize, concurrency, failed }, result);
  // An earlier run that stopped halfway: erase its leftovers first.
  await erase();

  while (result.batches < maxBatches) {
    const steps = await db.batch([
      db
        .prepare(
          `INSERT INTO guest_purge (user_id, queued_at)
           SELECT u.id, ? FROM user u WHERE ${INACTIVE_GUEST}
           ORDER BY u.updated_at LIMIT ?
           ON CONFLICT (user_id) DO NOTHING`,
        )
        .bind(now, cutoff, cutoff, batchSize),
      // Same transaction, so these are exactly the users just queued (older queue rows have no
      // user left). Sessions also go by ON DELETE CASCADE; deleting them here does not rely on it.
      db
        .prepare(`DELETE FROM session WHERE user_id IN (SELECT u.id FROM guest_purge p JOIN user u ON u.id = p.user_id WHERE ${INACTIVE_GUEST})`)
        .bind(cutoff, cutoff),
      db
        .prepare(`DELETE FROM user WHERE id IN (SELECT u.id FROM guest_purge p JOIN user u ON u.id = p.user_id WHERE ${INACTIVE_GUEST})`)
        .bind(cutoff, cutoff),
    ]);
    const count = steps[2]?.meta.changes ?? 0;
    if (count === 0) break;
    result.batches += 1;
    result.deleted += count;
    await opts.afterBatch?.(result.batches);
    await erase();
    if (count < batchSize) break;
    if (result.batches === maxBatches) result.more = (await countInactiveGuests(db, cutoff)) > 0;
  }
  return result;
}

async function countInactiveGuests(db: D1Database, cutoff: number): Promise<number> {
  const row = await db.prepare(`SELECT count(*) AS n FROM user u WHERE ${INACTIVE_GUEST}`).bind(cutoff, cutoff).first<{ n: number }>();
  return row?.n ?? 0;
}

/** Erases the Durable Objects of queued users that are gone from D1, oldest first, then unqueues them. */
async function erasePending(
  db: D1Database,
  progress: DurableObjectNamespace<UserProgress>,
  opts: { limit: number; concurrency: number; failed: Set<string> },
  result: GuestCleanupResult,
): Promise<void> {
  // A queued user who still exists was never deleted (cannot happen, as queueing and deleting share
  // a transaction): unqueue without erasing, so a live user's progress is never touched.
  const dropped = await db.prepare(`DELETE FROM guest_purge WHERE user_id IN (SELECT id FROM user)`).run();
  result.skipped += dropped.meta.changes ?? 0;

  const { results } = await db
    .prepare(`SELECT user_id FROM guest_purge WHERE user_id NOT IN (SELECT value FROM json_each(?)) ORDER BY queued_at LIMIT ?`)
    .bind(JSON.stringify([...opts.failed]), opts.limit)
    .all<{ user_id: string }>();
  const ids = results.map((r) => r.user_id);
  const done: string[] = [];
  for (let i = 0; i < ids.length; i += opts.concurrency) {
    const chunk = ids.slice(i, i + opts.concurrency);
    const outcomes = await Promise.allSettled(chunk.map((id) => progress.getByName(id).erase()));
    outcomes.forEach((o, j) => {
      const id = chunk[j]!;
      if (o.status === 'fulfilled') done.push(id);
      else {
        opts.failed.add(id);
        result.eraseFailed += 1;
      }
    });
  }
  if (done.length > 0) {
    await db.prepare(`DELETE FROM guest_purge WHERE user_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(done)).run();
    result.erased += done.length;
  }
}

/** Deletes only when the flag is "false" (any case, spaces ignored): a missing or mistyped value is a dry run. */
export function isDryRun(flag: string | undefined): boolean {
  return flag?.trim().toLowerCase() !== 'false';
}
