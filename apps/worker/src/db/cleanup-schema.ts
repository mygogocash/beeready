import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { user } from './auth-schema';

/**
 * Guests the clean-up job deleted from D1 whose UserProgress Durable Object is still to be erased
 * (see guest-cleanup.ts). A row is added in the same D1 transaction that deletes the guest and
 * removed once the object is erased, so a run that stops halfway is finished by the next one.
 */
export const guestPurge = sqliteTable(
  'guest_purge',
  {
    userId: text('user_id').primaryKey(),
    queuedAt: integer('queued_at').notNull(),
  },
  (t) => [index('guest_purge_queued_at_idx').on(t.queuedAt)],
);

/**
 * Receipts of account deletions (POST /api/account/delete), so that a retried request whose first
 * response was lost gets the real outcome instead of a bare 401. The request ID is random, made by
 * the app for one deletion and known only to that browser. No user ID or other personal data.
 * Rows older than DELETION_RECEIPT_DAYS are removed by the purge-queue cron (user-deletion.ts).
 */
export const accountDeletion = sqliteTable(
  'account_deletion',
  {
    requestId: text('request_id').primaryKey(),
    /** 1 once the user's progress object was erased by this request, 0 if left to the purge queue. */
    progressErased: integer('progress_erased').notNull(),
    /**
     * 1 once the ครูผู้ช่วย object (kruObjectName) was erased by this request too. A receipt written
     * by a Worker from before ครูผู้ช่วย (after a rollback) leaves it 0: that Worker erased only the
     * ก.พ. object, so its receipt can't vouch for the ครูผู้ช่วย data (the orphan sweep erases it).
     */
    kruErased: integer('kru_erased').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('account_deletion_created_at_idx').on(t.createdAt)],
);

/**
 * Learners who have ครูผู้ช่วย data (a UserProgress object of its own, kruObjectName). Added at
 * the first ครูผู้ช่วย profile save and removed once that object is erased. The purge-queue cron
 * also erases the object of any row whose user no longer exists, so a deletion that skipped it (an
 * older Worker without ครูผู้ช่วย, after a rollback) still erases it. No personal data but the ID.
 */
export const kruLearner = sqliteTable(
  'kru_learner',
  {
    userId: text('user_id').primaryKey(),
    addedAt: integer('added_at').notNull(),
    /** Earliest time the orphan sweep tries this row again after a failed erase (0: not yet tried). */
    retryAt: integer('retry_at').notNull().default(0),
  },
  (t) => [
    index('kru_learner_added_user_idx').on(t.addedAt, t.userId),
    index('kru_learner_retry_added_idx').on(t.retryAt, t.addedAt),
  ],
);

/**
 * Learner reports of a question (POST /api/reports), copied here once per user and question for the
 * admin's reports inbox. NO user ID, so a report cannot be traced to a learner; the note is free
 * text the learner typed, so rows older than QUESTION_REPORT_DAYS are removed. Read only through
 * GET /api/admin/reports, which needs the REPORTS_READ_TOKEN secret.
 */
export const questionReport = sqliteTable(
  'question_report',
  {
    id: text('id').primaryKey(),
    questionId: text('question_id').notNull(),
    reason: text('reason').notNull(),
    note: text('note'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('question_report_question_idx').on(t.questionId),
    index('question_report_created_q_idx').on(t.createdAt, t.questionId),
  ],
);

/**
 * Binds an email-verification token hash to the user whose email is being verified, so stale or
 * cross-user verification tokens cannot be replayed after an account change or expiration.
 */
export const emailVerifyBinding = sqliteTable(
  'email_verify_binding',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [
    index('email_verify_binding_user_idx').on(t.userId),
    index('email_verify_binding_expires_at_idx').on(t.expiresAt),
  ],
);

/**
 * Records evicted session token hashes (when maxDevices is exceeded) so cached session cookies
 * return `session_evicted` until the eviction entry expires.
 */
export const sessionEviction = sqliteTable(
  'session_eviction',
  {
    tokenHash: text('token_hash').primaryKey(),
    evictedAt: integer('evicted_at').notNull(),
  },
  (t) => [index('session_eviction_at_idx').on(t.evictedAt)],
);

/**
 * Official dates and full-set times the admin pushes (PUT /api/admin/kru-settings). Site-wide
 * values, no user data; the built-in values apply while a key has no row.
 */
export const kruSetting = sqliteTable('kru_setting', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/**
 * SLIP_R2 object keys queued for deletion after account deletion failed or overflowed the inline
 * delete cap (user-deletion.ts). Drained by finishPurges() once R2 deletes succeed. No user ID.
 */
export const r2Purge = sqliteTable(
  'r2_purge',
  {
    key: text('key').primaryKey(),
    queuedAt: integer('queued_at').notNull(),
    retryAt: integer('retry_at').notNull().default(0),
  },
  (t) => [index('r2_purge_retry_at_idx').on(t.retryAt)],
);
