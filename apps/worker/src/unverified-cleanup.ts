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
  AND COALESCE(u.is_anonymous, 0) = 0
  AND u.created_at >= ?
  AND u.created_at < ?
  AND EXISTS (SELECT 1 FROM account a WHERE a.user_id = u.id AND a.provider_id = 'credential')
  AND NOT EXISTS (SELECT 1 FROM account a WHERE a.user_id = u.id AND a.provider_id != 'credential')
  AND NOT EXISTS (SELECT 1 FROM session s WHERE s.user_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM kru_learner l WHERE l.user_id = u.id)`;

/** Deletes up to `limit` email sign-ups left unverified for UNVERIFIED_DAYS; returns how many. */
export async function cleanupUnverified(db: D1Database, opts: { since: number; now?: number; limit?: number }): Promise<number> {
  if (!Number.isFinite(opts.since) || opts.since <= 0) return 0;
  const cutoff = (opts.now ?? Date.now()) - UNVERIFIED_DAYS * DAY_MS;
  // One statement, so the check and the delete can't be split by a verification in between. Its
  // account (and any session) rows go with it by ON DELETE CASCADE.
  const r = await db.prepare(`DELETE FROM user WHERE id IN (SELECT u.id FROM user u WHERE ${UNVERIFIED} LIMIT ?)`).bind(opts.since, cutoff, opts.limit ?? 500).run();
  return r.meta.changes ?? 0;
}
