/** An email sign-up that never verified its address is deleted after this many days. */
export const UNVERIFIED_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * SQL condition on `u` for an email sign-up never verified (binds the cutoff). Such an account
 * can't sign in (requireEmailVerification), so it never had a session, a profile or a ครูผู้ช่วย
 * object: deleting its D1 rows is all there is. Deleting it frees the address for its owner,
 * also for a first Google sign-in, which an unverified password account with the same email
 * would otherwise block (automatic linking stays off, so it is never merged).
 */
const UNVERIFIED = `
  u.email_verified = 0
  AND (u.is_anonymous = 0 OR u.is_anonymous IS NULL)
  AND u.created_at >= ?
  AND u.created_at < ?
  AND EXISTS (SELECT 1 FROM account a WHERE a.user_id = u.id AND a.provider_id = 'credential')
  AND NOT EXISTS (SELECT 1 FROM account a WHERE a.user_id = u.id AND a.provider_id != 'credential')
  AND NOT EXISTS (SELECT 1 FROM session s WHERE s.user_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM kru_learner l WHERE l.user_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM pass p WHERE p.user_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM promo_claim pc WHERE pc.user_id = u.id)`;

/**
 * A new sign-up for an address that only has an unverified email account REPLACES that account,
 * so nobody can park an address with a password of their own: whoever signs up last, and then
 * proves the inbox, owns it. Only accounts made after `since` that never signed in are touched
 * (same rules as the clean-up, without the age limit). Returns how many were removed.
 */
export async function replaceUnverifiedByEmail(db: D1Database, email: string, since: number): Promise<number> {
  if (!Number.isFinite(since) || since <= 0) return 0;
  const r = await db
    .prepare(`DELETE FROM user WHERE id IN (SELECT u.id FROM user u WHERE u.email = lower(?) AND ${UNVERIFIED.replace('AND u.created_at < ?', 'AND ? > 0')})`)
    .bind(email, since, Date.now()).run();
  return r.meta.changes ?? 0;
}

/** Deletes up to `limit` email sign-ups left unverified for UNVERIFIED_DAYS; returns how many. */
export async function cleanupUnverified(db: D1Database, opts: { since: number; now?: number; limit?: number }): Promise<number> {
  if (!Number.isFinite(opts.since) || opts.since <= 0) return 0;
  const cutoff = (opts.now ?? Date.now()) - UNVERIFIED_DAYS * DAY_MS;
  // One statement, so the check and the delete can't be split by a verification in between. Its
  // account (and any session) rows go with it by ON DELETE CASCADE.
  const r = await db.prepare(`DELETE FROM user WHERE id IN (SELECT u.id FROM user u WHERE ${UNVERIFIED} LIMIT ?)`).bind(opts.since, cutoff, opts.limit ?? 500).run();
  return r.meta.changes ?? 0;
}
