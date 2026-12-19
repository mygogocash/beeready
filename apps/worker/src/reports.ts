/** The admin's copy of learner question reports (table question_report, no user ID). */

/** Rows older than this are removed: the note is free text a learner typed. */
export const QUESTION_REPORT_DAYS = 180;
const MAX_ROWS = 500;

export type StoredReport = { id: string; questionId: string; reason: string; note: string | null; createdAt: number };

export async function saveReportCopy(db: D1Database, r: StoredReport) {
  await db.batch([
    db.prepare(`DELETE FROM question_report WHERE created_at < ?`).bind(r.createdAt - QUESTION_REPORT_DAYS * 86_400_000),
    db.prepare(`INSERT INTO question_report (id, question_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`).bind(r.id, r.questionId, r.reason, r.note, r.createdAt),
  ]);
}

export async function listReports(db: D1Database, since: number): Promise<StoredReport[]> {
  const { results } = await db
    .prepare(`SELECT id, question_id AS questionId, reason, note, created_at AS createdAt FROM question_report WHERE created_at > ? ORDER BY created_at DESC LIMIT ?`)
    .bind(since, MAX_ROWS)
    .all<StoredReport>();
  return results;
}

/** Constant-time check of `Authorization: Bearer <token>` (compares SHA-256 digests). */
export async function tokenMatches(header: string | undefined, token: string): Promise<boolean> {
  const given = header?.startsWith('Bearer ') ? header.slice(7) : '';
  if (!given || !token) return false;
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([digest(given), digest(token)]);
  const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual(x: BufferSource, y: BufferSource): boolean };
  return subtle.timingSafeEqual(a, b);
}
