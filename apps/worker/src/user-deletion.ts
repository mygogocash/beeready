import { kruObjectName, type UserProgress } from './progress-do';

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
 * - D1, BeeReady: the tables in PER_USER_TABLES (none yet). `tutor_answers` (the AI tutor's texts)
 *   is shared by every learner and holds no user ID.
 * - The user's UserProgress Durable Object: profile, attempts, stats, question reports and the
 *   questions whose answer they were shown (`revealed`, the AI tutor's gate).
 * - TutorGenerator Durable Objects (one per AI tutor cache key) store nothing about a user.
 * test/user-data.test.ts fails when a D1 table, a table of the progress object or a new Durable
 * Object class is not accounted for here (deleted, exported or explicitly not per-user).
 *
 * Shared Durable Objects that hold rows about many users (such as a weekly ranking board: user
 * ID, display name, XP) are not erased with the user's own object: remove the user's rows from
 * them in deleteAccount (see the note there).
 *
 * Crash safety: one D1 transaction queues the user IDs in `guest_purge` (the purge queue; both
 * callers use it despite the name) and deletes their D1 rows. The Durable Objects are erased
 * afterwards (eraseDeleted, which leaves a tombstone so that a late write cannot recreate data),
 * and each queue row is removed once its object is erased. If anything stops after the
 * transaction, finishPurges() erases the rest: it runs every hour from the purge-queue Cron
 * Trigger, and before the daily guest clean-up whatever its dry-run flag. Repeating any step is
 * harmless.
 */

/** How long a deletion receipt (account_deletion) answers a retried request. */
export const DELETION_RECEIPT_DAYS = 7;
const DAY_MS = 86_400_000;

/**
 * BeeReady's own D1 tables with one row (or more) per user. Add every new per-user table here,
 * e.g. the weekly ranking's entries, so that account deletion and the guest clean-up delete its
 * rows in the same transaction as the user. Rows are matched on `column` = the user ID.
 */
export const PER_USER_TABLES: readonly { table: string; column: string }[] = [
  { table: 'pass', column: 'user_id' },
  { table: 'promo_claim', column: 'user_id' },
  // The plan picked on a package card before sign-up (signup-plan.ts).
  { table: 'signup_plan', column: 'user_id' },
  // The contact e-mail typed at checkout (billing.ts).
  { table: 'pay_email', column: 'user_id' },
  // Where the account came from: the ref/UTM tag kept at the first profile save (funnel.ts).
  { table: 'signup_source', column: 'user_id' },
  // PromptPay orders (promptpay.ts). Slip objects in SLIP_R2 are deleted in deleteAccount; `used_slip` is never deleted.
  { table: 'pp_order', column: 'user_id' },
  // Unique usernames (kru/routes.ts): freed when the account goes.
  { table: 'kru_username', column: 'user_id' },
  // Admin learner page (admin-learners.ts): device history, team notes and added days.
  { table: 'device_log', column: 'user_id' },
  { table: 'set_run', column: 'user_id' },
  { table: 'lesson_read', column: 'user_id' },
  { table: 'admin_note', column: 'user_id' },
  { table: 'day_grant', column: 'user_id' },
  // Notifications (notices.ts): inbox, settings, push tokens.
  { table: 'notice', column: 'user_id' },
  { table: 'notice_pref', column: 'user_id' },
  { table: 'push_token', column: 'user_id' },
];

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

function enqueuePurge(db: D1Database, userId: string, now: number): D1PreparedStatement {
  return db.prepare('INSERT INTO guest_purge (user_id, queued_at) VALUES (?, ?) ON CONFLICT (user_id) DO NOTHING').bind(userId, now);
}

/** After a successful guest transfer, retire the identity before erasing its progress object. */
export async function retireLinkedGuest(db: D1Database, progress: DurableObjectNamespace<UserProgress>, userId: string): Promise<void> {
  const [kruRes] = await db.batch([
    db.prepare(`SELECT 1 AS x FROM kru_learner WHERE user_id = ?`).bind(userId),
    enqueuePurge(db, userId, Date.now()),
    ...deleteUsersStatements(db, '?', [userId]),
  ]);
  const hasKru = (kruRes?.results?.length ?? 0) > 0;
  try {
    await eraseQueued(db, progress, [userId], 1, hasKru ? undefined : { skipKruIds: new Set([userId]) });
  } catch (e) {
    // The sign-in and identity retirement are complete. The scheduled purge retries the erase.
    console.warn(JSON.stringify({ event: 'guest_move_followup_failed', error: String(e) }));
  }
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
 * run does not retry the same object over and over; they also move to the back of the queue
 * (queued_at = now), so later runs reach the rows behind them first.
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
export async function eraseQueued(
  db: D1Database,
  progress: DurableObjectNamespace<UserProgress>,
  ids: string[],
  concurrency: number,
  opts?: { skipKruIfUnlisted?: boolean; skipKruIds?: Set<string> },
): Promise<{ erased: number; failedIds: string[] }> {
  const done: string[] = [];
  const failedIds: string[] = [];
  let listedKru: Set<string> | null = null;
  if (opts?.skipKruIfUnlisted && ids.length > 0) {
    const res = await db
      .prepare(`SELECT user_id FROM kru_learner WHERE user_id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(ids))
      .all<{ user_id: string }>();
    listedKru = new Set(res.results.map((r) => r.user_id));
  }
  for (let i = 0; i < ids.length; i += concurrency) {
    const chunk = ids.slice(i, i + concurrency);
    // Both of the user's objects: the ก.พ. one and (when not skipped for an unlisted anonymous guest)
    // the ครูผู้ช่วย one (kruObjectName). Erases settle before the next chunk, and the user counts
    // as done only when all scheduled erases succeeded.
    const outcomes = await Promise.all(
      chunk.map((id) => {
        const skipKru = opts?.skipKruIds?.has(id) || (listedKru !== null && !listedKru.has(id));
        const tasks: Promise<unknown>[] = [progress.getByName(id).eraseDeleted()];
        if (!skipKru) tasks.push(progress.getByName(kruObjectName(id)).eraseDeleted());
        return Promise.allSettled(tasks);
      }),
    );
    outcomes.forEach((o, j) => (o.every((x) => x.status === 'fulfilled') ? done : failedIds).push(chunk[j]!));
  }
  if (done.length > 0) {
    await db.batch([
      db.prepare(`DELETE FROM guest_purge WHERE user_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(done)),
      // Both objects are erased (or guest had no kru_learner row): nothing is left for eraseOrphanKru.
      db.prepare(`DELETE FROM kru_learner WHERE user_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(done)),
    ]);
  }
  if (failedIds.length > 0) {
    // To the back of the queue: rows that keep failing never take every slot of the next runs.
    await db
      .prepare(`UPDATE guest_purge SET queued_at = ? WHERE user_id IN (SELECT value FROM json_each(?))`)
      .bind(Date.now(), JSON.stringify(failedIds))
      .run();
  }
  return { erased: done.length, failedIds };
}

/**
 * Finishes deletions that stopped after their D1 transaction (an account deletion whose erase
 * failed, a clean-up run that was cut short): up to `maxBatches` batches of the oldest queue rows.
 * IDs whose erase fails go into `failed` and are not selected again in this run (pass the same set
 * to the guest clean-up), so a few failing objects never hold up the rows behind them. Also drops
 * deletion receipts older than DELETION_RECEIPT_DAYS.
 *
 * Runs every hour (the purge-queue Cron Trigger) and before the daily guest clean-up, also when
 * the clean-up is a dry run: these users are already gone from D1. 3 batches of 100 keep an hourly
 * run well inside an invocation's subrequest budget.
 */
export async function finishPurges(
  db: D1Database,
  progress: DurableObjectNamespace<UserProgress>,
  opts: {
    batchSize?: number;
    maxBatches?: number;
    concurrency?: number;
    failed?: Set<string>;
    now?: number;
    includeOrphanScan?: boolean;
    slipR2?: R2Bucket;
  } = {},
): Promise<EraseResult> {
  const batchSize = opts.batchSize ?? 100;
  const maxBatches = opts.maxBatches ?? 3;
  const failed = opts.failed ?? new Set<string>();
  const total: EraseResult = { erased: 0, eraseFailed: 0, skipped: 0 };
  for (let batch = 0; batch < maxBatches; batch++) {
    const r = await erasePending(db, progress, { limit: batchSize, concurrency: opts.concurrency ?? 6, failed });
    total.erased += r.erased;
    total.eraseFailed += r.eraseFailed;
    total.skipped += r.skipped;
    if (r.erased + r.eraseFailed < batchSize) break; // the queue is drained (failed IDs aside)
  }
  if (opts.includeOrphanScan ?? true) {
    const orphans = await eraseOrphanKru(db, progress, { limit: batchSize, failed, now: opts.now ?? Date.now() });
    total.erased += orphans.erased;
    total.eraseFailed += orphans.failed;
  }
  const now = opts.now ?? Date.now();
  await drainR2Purge(db, opts.slipR2, { limit: Math.min(batchSize, R2_DELETE_CHUNK), now });
  await db.prepare(`DELETE FROM account_deletion WHERE created_at < ?`).bind(now - DELETION_RECEIPT_DAYS * DAY_MS).run();
  return total;
}

const R2_DELETE_CHUNK = 1000;
const R2_PURGE_RETRY_MS = 60 * 60 * 1000;

/**
 * Drains queued SLIP_R2 deletions from `r2_purge`. Gracefully skips when `slipR2` is undefined,
 * and backs off failed batches by R2_PURGE_RETRY_MS so persistent failures never block DO purges.
 */
export async function drainR2Purge(
  db: D1Database,
  slipR2: R2Bucket | undefined,
  opts: { limit?: number; now?: number } = {},
): Promise<{ deleted: number; failed: number }> {
  if (!slipR2) return { deleted: 0, failed: 0 };
  const limit = Math.max(1, Math.min(opts.limit ?? R2_DELETE_CHUNK, R2_DELETE_CHUNK));
  const now = opts.now ?? Date.now();
  const { results } = await db
    .prepare(`SELECT key FROM r2_purge WHERE retry_at <= ?1 ORDER BY retry_at, queued_at LIMIT ?2`)
    .bind(now, limit)
    .all<{ key: string }>();
  const keys = results.map((r) => r.key).filter(Boolean);
  if (keys.length === 0) return { deleted: 0, failed: 0 };
  try {
    await slipR2.delete(keys);
    await db
      .prepare(`DELETE FROM r2_purge WHERE key IN (SELECT value FROM json_each(?1))`)
      .bind(JSON.stringify(keys))
      .run();
    return { deleted: keys.length, failed: 0 };
  } catch (e) {
    console.warn(JSON.stringify({ event: 'r2_purge_failed', count: keys.length, error: String(e) }));
    await db
      .prepare(`UPDATE r2_purge SET retry_at = ?1 WHERE key IN (SELECT value FROM json_each(?2))`)
      .bind(now + R2_PURGE_RETRY_MS, JSON.stringify(keys))
      .run()
      .catch(() => undefined);
    return { deleted: 0, failed: keys.length };
  }
}

/**
 * Erases the ครูผู้ช่วย object of listed learners whose user no longer exists, then unlists them.
 * Covers deletions that erased only the ก.พ. object: one made by a Worker from before ครูผู้ช่วย
 * (after a rollback), or a purge-queue row such a Worker consumed. A row whose erase failed waits
 * ORPHAN_RETRY_MS before it is tried again, so rows that keep failing never block newer ones.
 */
export async function eraseOrphanKru(
  db: D1Database,
  progress: DurableObjectNamespace<UserProgress>,
  opts: { limit: number; failed: Set<string>; now: number },
): Promise<{ erased: number; failed: number }> {
  const { results } = await db
    .prepare(
      `SELECT user_id FROM kru_learner
       WHERE retry_at <= ? AND NOT EXISTS (SELECT 1 FROM user u WHERE u.id = kru_learner.user_id)
         AND user_id NOT IN (SELECT value FROM json_each(?))
       ORDER BY retry_at, added_at LIMIT ?`,
    )
    .bind(opts.now, JSON.stringify([...opts.failed]), opts.limit)
    .all<{ user_id: string }>();
  const ids = results.map((r) => r.user_id);
  const done: string[] = [];
  const failedIds: string[] = [];
  const concurrency = 6;
  for (let i = 0; i < ids.length; i += concurrency) {
    const chunk = ids.slice(i, i + concurrency);
    const outcomes = await Promise.allSettled(chunk.map((id) => progress.getByName(kruObjectName(id)).eraseDeleted()));
    outcomes.forEach((o, j) => (o.status === 'fulfilled' ? done : failedIds).push(chunk[j]!));
  }
  failedIds.forEach((id) => opts.failed.add(id));
  const writes = [];
  if (done.length > 0) writes.push(db.prepare(`DELETE FROM kru_learner WHERE user_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(done)));
  // Still eligible, but behind every row not yet tried.
  if (failedIds.length > 0) {
    writes.push(
      db.prepare(`UPDATE kru_learner SET retry_at = ? WHERE user_id IN (SELECT value FROM json_each(?))`).bind(opts.now + ORPHAN_RETRY_MS, JSON.stringify(failedIds)),
    );
  }
  if (writes.length > 0) await db.batch(writes);
  return { erased: done.length, failed: failedIds.length };
}

/** How long an orphan whose erase failed waits before the sweep tries it again. */
export const ORPHAN_RETRY_MS = 6 * 60 * 60 * 1000;

/** What a retried deletion request learns from its receipt, or null when there is none. */
export async function deletionReceipt(db: D1Database, requestId: string): Promise<{ progressErased: boolean } | null> {
  const row = await db
    .prepare(`SELECT progress_erased, kru_erased FROM account_deletion WHERE request_id = ?`)
    .bind(requestId)
    .first<{ progress_erased: number; kru_erased: number }>();
  // Erased only when both objects were: a receipt from a Worker before ครูผู้ช่วย covers only the
  // ก.พ. one (kru_erased stays 0), and the orphan sweep finishes the other later.
  return row ? { progressErased: row.progress_erased === 1 && row.kru_erased === 1 } : null;
}

/**
 * Deletes one user and all their data (account deletion). Idempotent: a repeat finds nothing left
 * in D1 and the object already erased. Crash-safe: the queue row is written in the same transaction
 * as the deletion, so if the erase fails or the Worker stops, finishPurges() erases the object
 * later. `requestId` (made by the app, one per deletion) gets a receipt in the same transaction, so
 * a retry whose first response was lost learns the outcome (deletionReceipt). Nothing after the
 * transaction throws: the account is gone, and the caller must say so. Returns whether the progress
 * object was erased now.
 */
export async function deleteAccount(
  db: D1Database,
  progress: DurableObjectNamespace<UserProgress>,
  userId: string,
  requestId: string,
  now: number = Date.now(),
  slipR2?: R2Bucket,
): Promise<{ usersDeleted: number; progressErased: boolean }> {
  // Best-effort remove the first chunk of retained PromptPay slip images before deleting pp_order rows.
  // Any failed chunk (or keys beyond R2's 1000-key delete limit) is enqueued atomically in `r2_purge`
  // inside the deletion batch below. Never delete from `used_slip` (immutable replay-prevention table).
  let failedSlipKeys: string[] = [];
  if (slipR2) {
    try {
      const { results } = await db
        .prepare(`SELECT slip_key FROM pp_order WHERE user_id = ?1 AND slip_key IS NOT NULL UNION ALL SELECT extra_key FROM pp_order WHERE user_id = ?1 AND extra_key IS NOT NULL UNION ALL SELECT refund_key FROM pp_order WHERE user_id = ?1 AND refund_key IS NOT NULL UNION ALL SELECT slip_key FROM pass WHERE user_id = ?1 AND slip_key IS NOT NULL`)
        .bind(userId)
        .all<{ slip_key: string }>();
      const keys = Array.from(new Set(results.map((r) => r.slip_key).filter(Boolean)));
      if (keys.length > 0) {
        const firstChunk = keys.slice(0, R2_DELETE_CHUNK);
        const overflow = keys.slice(R2_DELETE_CHUNK);
        try {
          await slipR2.delete(firstChunk);
          failedSlipKeys = overflow;
        } catch (e) {
          console.warn(JSON.stringify({ event: 'slip_cleanup_failed', error: String(e) }));
          failedSlipKeys = keys;
        }
      }
    } catch (e) {
      console.warn(JSON.stringify({ event: 'slip_cleanup_failed', error: String(e) }));
    }
  }
  const batchStmts: D1PreparedStatement[] = [
    db
      .prepare(
        `SELECT u.is_anonymous, EXISTS (SELECT 1 FROM kru_learner kl WHERE kl.user_id = u.id) AS has_kru
         FROM user u WHERE u.id = ?`,
      )
      .bind(userId),
    enqueuePurge(db, userId, now),
    db
      .prepare(`INSERT INTO account_deletion (request_id, progress_erased, created_at) VALUES (?, 0, ?) ON CONFLICT (request_id) DO NOTHING`)
      .bind(requestId, now),
    ...(failedSlipKeys.length > 0
      ? [
          db
            .prepare(
              `INSERT INTO r2_purge (key, queued_at, retry_at)
               SELECT value, ?1, 0 FROM json_each(?2)
               WHERE value IS NOT NULL AND value != ''
               ON CONFLICT (key) DO NOTHING`,
            )
            .bind(now, JSON.stringify(failedSlipKeys)),
        ]
      : []),
    ...deleteUsersStatements(db, '?', [userId]),
  ];
  const steps = await db.batch(batchStmts);
  const userInfo = steps[0]?.results?.[0] as { is_anonymous: number | null; has_kru: number } | undefined;
  const usersDeleted = steps[steps.length - 1]?.meta.changes ?? 0;
  const skipKru = userInfo?.is_anonymous === 1 && !userInfo.has_kru;
  const eraseOpts = skipKru ? { skipKruIds: new Set([userId]) } : undefined;
  // The weekly boards (shared Durable Objects with per-user rows): the progress object takes the
  // user off the current and previous week's boards before it erases itself (eraseDeleted, which
  // the purge queue retries until the boards could be reached).
  // Erase now rather than waiting for the purge queue; one quick retry for a transient failure.
  let progressErased = false;
  try {
    let erased = (await eraseQueued(db, progress, [userId], 1, eraseOpts)).erased;
    if (erased === 0) erased = (await eraseQueued(db, progress, [userId], 1, eraseOpts)).erased;
    progressErased = erased === 1;
    if (progressErased) {
      await db.prepare(`UPDATE account_deletion SET progress_erased = 1, kru_erased = 1 WHERE request_id = ?`).bind(requestId).run();
    }
  } catch (e) {
    // D1 failed after the deletion (unqueueing or the receipt): the purge queue finishes the erase.
    console.warn(JSON.stringify({ event: 'account_delete_followup_failed', error: String(e) }));
  }
  return { usersDeleted, progressErased };
}
