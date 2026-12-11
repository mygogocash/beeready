import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Guests the clean-up job deleted from D1 whose UserProgress Durable Object is still to be erased
 * (see guest-cleanup.ts). A row is added in the same D1 transaction that deletes the guest and
 * removed once the object is erased, so a run that stops halfway is finished by the next one.
 */
export const guestPurge = sqliteTable('guest_purge', {
  userId: text('user_id').primaryKey(),
  queuedAt: integer('queued_at').notNull(),
});
