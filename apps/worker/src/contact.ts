import { CONTACT_RETENTION_DAYS, type ContactMessage } from '@beeready/shared';

/**
 * Contact form storage (POST /api/contact in index.ts): one D1 row per message, plus a
 * `contact_message` event in Workers Logs, the same way question reports are forwarded today.
 *
 * Limits, in order: a Workers rate-limit binding (CONTACT_LIMIT, per IP per minute), then a daily cap
 * per IP counted here from D1. The IP is never stored: rows keep an HMAC of it (keyed with the
 * Worker's BETTER_AUTH_SECRET), which is enough to count and cannot be reversed without the secret.
 */

/** Messages per IP in 24 hours, after which the Worker answers 429 until the oldest one ages out. */
export const CONTACT_DAILY_LIMIT = 10;
export { CONTACT_RETENTION_DAYS };
const DAY_MS = 86_400_000;

export async function ipHash(secret: string, ip: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`contact-ip:${ip}`));
  return [...new Uint8Array(mac).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Messages from this IP hash in the last 24 hours. */
export async function recentFromIp(db: D1Database, hash: string, now: number): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM contact_message WHERE ip_hash = ? AND created_at > ?')
    .bind(hash, now - DAY_MS)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export interface StoredContact extends ContactMessage {
  id: string;
  createdAt: number;
  userId: string | null;
}

export async function storeContact(db: D1Database, msg: StoredContact, hash: string): Promise<void> {
  await db
    .prepare(
      'INSERT INTO contact_message (id, created_at, topic, name, email, message, user_id, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(msg.id, msg.createdAt, msg.topic, msg.name, msg.email, msg.message, msg.userId, hash)
    .run();
}

/** Deletes messages older than the retention period; returns how many. */
export async function purgeContactMessages(db: D1Database, now: number): Promise<number> {
  const res = await db.prepare('DELETE FROM contact_message WHERE created_at < ?').bind(now - CONTACT_RETENTION_DAYS * DAY_MS).run();
  return res.meta.changes ?? 0;
}
