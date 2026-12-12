import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Messages from the contact form (POST /api/contact, src/contact.ts). Each one is also logged once
 * as a `contact_message` event in Workers Logs, which is where they are read until an inbox exists.
 * Kept 180 days (deleted by the daily Cron Trigger). `ip_hash` is an HMAC of the client IP, used
 * only for the daily per-IP cap; the IP itself is never stored.
 */
export const contactMessage = sqliteTable(
  'contact_message',
  {
    id: text('id').primaryKey(),
    createdAt: integer('created_at').notNull(),
    topic: text('topic').notNull(),
    name: text('name'),
    email: text('email').notNull(),
    message: text('message').notNull(),
    /** The sender's BeeReady user, when they were signed in (guest or Google). */
    userId: text('user_id'),
    ipHash: text('ip_hash').notNull(),
  },
  (t) => [
    index('contact_message_ip_created_idx').on(t.ipHash, t.createdAt),
    index('contact_message_created_idx').on(t.createdAt),
  ],
);
