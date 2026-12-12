import { CONTACT_RETENTION_DAYS, type ContactMessage } from '@beeready/shared';

/**
 * Contact form storage (POST /api/contact in index.ts): one D1 row per message (the only copy of
 * the name, email, text and user ID, purged after CONTACT_RETENTION_DAYS), plus a `contact_message`
 * event in Workers Logs with the message ID and topic only.
 *
 * Limits, in order: a Workers rate-limit binding (CONTACT_LIMIT, per IP per minute), then a daily cap
 * per IP counted here from D1, in the same statement as the insert. The IP is never stored: rows keep an HMAC of it (keyed with the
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

/**
 * Reads a request body as UTF-8 text, stopping as soon as it passes `max` bytes, so a large or
 * chunked body (no Content-Length) is never buffered whole. Returns null when it is too large.
 */
export async function readTextLimited(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get('content-length') ?? 0) > max) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export interface StoredContact extends ContactMessage {
  id: string;
  createdAt: number;
  userId: string | null;
}

/**
 * Stores the message unless this IP hash already sent CONTACT_DAILY_LIMIT in the last 24 hours, or
 * the sender's account (`userId`) no longer exists. Both checks and the insert are one statement:
 * two requests at once cannot both take the last place, and a message is never attached to an
 * account that a deletion or a Google link (guest retirement) removed after the session check.
 * Either the row exists before that removal, which then deletes or moves it with the account's
 * other rows (PER_USER_TABLES, retireLinkedGuest), or it is not stored at all.
 * - 'daily_limit': the IP's cap was reached, nothing stored;
 * - 'account_gone': the account was removed meanwhile, nothing stored; a retry with the browser's
 *   current session (none, or the account it was linked to) stores it.
 */
export async function storeContact(db: D1Database, msg: StoredContact, hash: string): Promise<'stored' | 'daily_limit' | 'account_gone'> {
  const res = await db
    .prepare(
      `INSERT INTO contact_message (id, created_at, topic, name, email, message, user_id, ip_hash)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8
       WHERE (SELECT COUNT(*) FROM contact_message WHERE ip_hash = ?8 AND created_at > ?9) < ?10
         AND (?7 IS NULL OR EXISTS (SELECT 1 FROM user WHERE id = ?7))`,
    )
    .bind(msg.id, msg.createdAt, msg.topic, msg.name, msg.email, msg.message, msg.userId, hash, msg.createdAt - DAY_MS, CONTACT_DAILY_LIMIT)
    .run();
  if ((res.meta.changes ?? 0) > 0) return 'stored';
  if (msg.userId !== null && !(await db.prepare('SELECT 1 FROM user WHERE id = ?').bind(msg.userId).first())) return 'account_gone';
  return 'daily_limit';
}

/**
 * Points a guest's contact messages at the account they linked. Run in the same D1 transaction that
 * retires the guest (retireLinkedGuest), so messages sent while the link was under way move too,
 * and they end up with the same account as the progress that transaction completes the move of.
 */
export function relinkContactStatement(db: D1Database, fromUserId: string, toUserId: string): D1PreparedStatement {
  return db.prepare('UPDATE contact_message SET user_id = ? WHERE user_id = ?').bind(toUserId, fromUserId);
}

/** Deletes messages older than the retention period; returns how many. */
export async function purgeContactMessages(db: D1Database, now: number): Promise<number> {
  const res = await db.prepare('DELETE FROM contact_message WHERE created_at < ?').bind(now - CONTACT_RETENTION_DAYS * DAY_MS).run();
  return res.meta.changes ?? 0;
}
