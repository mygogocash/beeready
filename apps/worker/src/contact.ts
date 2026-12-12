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
 * Stores the message unless this IP hash already sent CONTACT_DAILY_LIMIT in the last 24 hours.
 * The count and the insert are one statement, so two requests at once cannot both take the last
 * place. Returns false when the cap was reached (nothing stored).
 */
export async function storeContact(db: D1Database, msg: StoredContact, hash: string): Promise<boolean> {
  const res = await db
    .prepare(
      `INSERT INTO contact_message (id, created_at, topic, name, email, message, user_id, ip_hash)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM contact_message WHERE ip_hash = ? AND created_at > ?) < ?`,
    )
    .bind(msg.id, msg.createdAt, msg.topic, msg.name, msg.email, msg.message, msg.userId, hash, hash, msg.createdAt - DAY_MS, CONTACT_DAILY_LIMIT)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

/**
 * Points a guest's contact messages at the account they signed in to (auth.ts, onLinkAccount, after
 * the progress has moved), so support finds the account that holds the progress. Best effort: a
 * failure is logged without IDs and never fails the sign-in; the messages then keep the old guest
 * ID, and support still has the sender's email. Returns whether it worked.
 */
export async function relinkContactMessages(db: D1Database, fromUserId: string, toUserId: string): Promise<boolean> {
  try {
    await db.prepare('UPDATE contact_message SET user_id = ? WHERE user_id = ?').bind(toUserId, fromUserId).run();
    return true;
  } catch (e) {
    console.log(JSON.stringify({ event: 'contact_relink_failed', error: e instanceof Error ? e.name : 'unknown' }));
    return false;
  }
}

/** Deletes messages older than the retention period; returns how many. */
export async function purgeContactMessages(db: D1Database, now: number): Promise<number> {
  const res = await db.prepare('DELETE FROM contact_message WHERE created_at < ?').bind(now - CONTACT_RETENTION_DAYS * DAY_MS).run();
  return res.meta.changes ?? 0;
}
