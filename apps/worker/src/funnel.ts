/**
 * Cookieless step counts for the sign-up funnel, and where an account came from.
 *
 * - `POST /api/funnel` adds 1 to a counter for (day, step, ref tag). Nothing about the visitor is
 *   stored: no id, no cookie, no address. So it needs no consent (an anonymous statistic).
 * - `saveSource` keeps the ref/UTM tag of the link an account came from, once, when the profile is
 *   first saved (the account owner can see and delete it with the account).
 */

/** The steps that can be counted. Anything else is refused. */
export const FUNNEL_EVENTS = [
  'landing_cta',
  'register_start',
  'register_done',
  'lesson_start',
  'quiz_done',
  'set_start',
  'set_submit',
  'plans_view',
  'plan_click',
  'line_click',
  'free_start',
  'free_done',
  'free_to_register',
] as const;
export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

const TAG = /^[a-z0-9_-]{1,40}$/;

export function cleanTag(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim().toLowerCase();
  return TAG.test(t) ? t : null;
}

export function isFunnelEvent(v: unknown): v is FunnelEvent {
  return typeof v === 'string' && (FUNNEL_EVENTS as readonly string[]).includes(v);
}

/** Bangkok calendar day (UTC+7) of a time, YYYY-MM-DD. */
export function bangkokDay(ms: number): string {
  return new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
}

export async function countStep(db: D1Database, event: FunnelEvent, ref: string | null, now = Date.now()): Promise<void> {
  await db
    .prepare(`INSERT INTO funnel_count (day, event, ref, n) VALUES (?1, ?2, ?3, 1) ON CONFLICT(day, event, ref) DO UPDATE SET n = n + 1`)
    .bind(bangkokDay(now), event, ref ?? '')
    .run();
}

export interface SourceInput {
  ref?: unknown;
  utmSource?: unknown;
  utmMedium?: unknown;
  utmCampaign?: unknown;
}

/** Saves the source once per account (a later call changes nothing). Returns whether a row was written. */
export async function saveSource(db: D1Database, userId: string, input: SourceInput, now = Date.now()): Promise<boolean> {
  const ref = cleanTag(input.ref);
  const s = cleanTag(input.utmSource);
  const m = cleanTag(input.utmMedium);
  const c = cleanTag(input.utmCampaign);
  if (!ref && !s && !m && !c) return false;
  const r = await db
    .prepare(`INSERT OR IGNORE INTO signup_source (user_id, ref, utm_source, utm_medium, utm_campaign, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
    .bind(userId, ref, s, m, c, now)
    .run();
  return (r.meta.changes ?? 0) > 0;
}
