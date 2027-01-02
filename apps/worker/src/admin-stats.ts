/**
 * The admin overview's numbers (GET /api/admin/overview, Bearer SETTINGS_WRITE_TOKEN; 404 without it).
 * Counts only: no names, emails or user IDs leave this route.
 *
 * Plan state per learner follows the app's rule (billing.passUntil + kru trialStatus): a live pass is
 * "paid"; otherwise the trial runs trialDays from the account's creation (the app counts from the
 * first profile save, which is the same day for nearly everyone), and after that it is "expired".
 */
import type { Context, Hono } from 'hono';

import type { Env } from './env';
import { roundAt } from './free-round';
import { loadSettings } from './kru/settings';
import { promoConfig } from './promo';
import { tokenMatches } from './reports';

const noStore = { 'Cache-Control': 'private, no-store' };
const DAY = 86_400_000;
const BKK = 7 * 3_600_000;

/** Start of the Bangkok day / month that holds `now`, as epoch ms. */
export function bangkokStarts(now: number): { day: number; month: number } {
  const local = new Date(now + BKK);
  const day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - BKK;
  const month = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - BKK;
  return { day, month };
}

export type AdminTokenScope = 'read' | 'slips' | 'learners' | 'settings';

export type AdminTokenEnv = Env & {
  ADMIN_READ_TOKEN?: string;
  ADMIN_SLIPS_TOKEN?: string;
  ADMIN_LEARNER_MUTATE_TOKEN?: string;
};

const SCOPE_SECRET_KEY: Record<AdminTokenScope, keyof AdminTokenEnv> = {
  read: 'ADMIN_READ_TOKEN',
  slips: 'ADMIN_SLIPS_TOKEN',
  learners: 'ADMIN_LEARNER_MUTATE_TOKEN',
  settings: 'SETTINGS_WRITE_TOKEN',
};

function sanitizeAuditOperator(raw: string | undefined): string {
  if (!raw) return 'unknown';
  const cleaned = raw.replace(/[\x00-\x1f\x7f]+/g, '').trim().slice(0, 120);
  return cleaned || 'unknown';
}

export function logAdminAudit<E extends { Bindings: Env }>(
  c: Context<E>,
  action: string,
  details: Record<string, string | number | boolean | null | undefined> = {},
): void {
  console.info(
    JSON.stringify({
      ...details,
      event: 'admin_audit',
      action,
      operator: sanitizeAuditOperator(c.req.header('x-admin-operator')),
      method: c.req.method,
      path: c.req.path,
      at: Date.now(),
    }),
  );
}

/**
 * Verifies the Bearer token for `/api/admin/*`. When a scoped secret is configured, ONLY that
 * scoped token is accepted (blast-radius isolation); when unset, falls back to SETTINGS_WRITE_TOKEN.
 */
export async function requireAdminToken<E extends { Bindings: Env }>(
  c: Context<E>,
  scope?: AdminTokenScope,
): Promise<Response | null> {
  const env = c.env as AdminTokenEnv;
  const scopedKey = scope ? SCOPE_SECRET_KEY[scope] : undefined;
  const scopedValue = scopedKey ? env[scopedKey] : undefined;
  const token = typeof scopedValue === 'string' && scopedValue.length > 0 ? scopedValue : env.SETTINGS_WRITE_TOKEN;
  if (!token) return c.json({ error: 'not_found' }, 404, noStore);
  if (!(await tokenMatches(c.req.header('authorization'), token))) return c.json({ error: 'unauthorized' }, 401, noStore);
  return null;
}

export const GRANT_PLAN = 'grant';

/**
 * Single-pass join over `pass` (collapsing separate bought/grant scans) plus `promo_claim`.
 * Expects `?1 = now` when `liveOnly` is true, and `?2 = trialFrom` in `STATE_SQL`.
 */
export function buildAccessJoin(liveOnly: boolean): string {
  const filter = liveOnly ? `revoked_at IS NULL AND expires_at > ?1` : `revoked_at IS NULL`;
  return `
  LEFT JOIN (
    SELECT user_id,
           MAX(CASE WHEN plan != '${GRANT_PLAN}' THEN expires_at END) AS paid_until,
           MAX(CASE WHEN plan = '${GRANT_PLAN}' THEN expires_at END) AS grant_until
    FROM pass
    WHERE ${filter}
    GROUP BY +user_id
  ) ap ON ap.user_id = u.id
  LEFT JOIN promo_claim pc ON pc.user_id = u.id`;
}

/** Shared learner state expression (`?1 = now`, `?2 = Bangkok trial cut-off`). */
export const STATE_SQL = `CASE
    WHEN ap.paid_until > ?1 THEN 'paid'
    WHEN ap.grant_until > ?1 OR (pc.kind = 'promo' AND pc.expires_at > ?1) OR u.created_at >= ?2 THEN 'trial'
    ELSE 'expired' END`;

export type AdminOverview = {
  users: { total: number; today: number; month: number; trial: number; paid: number; expired: number };
  revenue: { month: number; orders: number; byPlan: { plan: string; orders: number; amount: number }[] };
  slipsWaiting: number;
  freeToday: number;
  trialDays: number;
};

export async function adminOverview(env: Env, now = Date.now()): Promise<AdminOverview> {
  await loadSettings(env.DB);
  const { trialDays } = promoConfig(env);
  const { day, month } = bangkokStarts(now);
  // A trial that started on or after this moment still has days left (whole Bangkok days, like trialStatus).
  const trialFrom = day - (trialDays - 1) * DAY;
  const db = env.DB;
  const [summaryRes, revenueRes, slipsRes, freeRes] = await db.batch([
    db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN u.created_at >= ?3 THEN 1 ELSE 0 END), 0) AS today,
                COALESCE(SUM(CASE WHEN u.created_at >= ?4 THEN 1 ELSE 0 END), 0) AS month,
                COALESCE(SUM(CASE WHEN ${STATE_SQL} = 'paid' THEN 1 ELSE 0 END), 0) AS paid,
                COALESCE(SUM(CASE WHEN ${STATE_SQL} = 'trial' THEN 1 ELSE 0 END), 0) AS trial,
                COALESCE(SUM(CASE WHEN ${STATE_SQL} = 'expired' THEN 1 ELSE 0 END), 0) AS expired
         FROM user u
         ${buildAccessJoin(true)}
         WHERE COALESCE(u.is_anonymous, 0) = 0`,
      )
      .bind(now, trialFrom, day, month),
    db
      .prepare(`SELECT plan, COUNT(*) AS orders, SUM(amount_thb) AS amount FROM pass WHERE created_at >= ?1 AND revoked_at IS NULL AND plan != '${GRANT_PLAN}' GROUP BY +plan`)
      .bind(month),
    db.prepare(`SELECT COUNT(*) AS n FROM pp_order WHERE status = 'review'`),
    db.prepare(`SELECT COUNT(*) AS n FROM free_play WHERE round = ?1`).bind(roundAt(now)),
  ]);
  const summary = summaryRes!.results[0] as
    | { total: number; today: number; month: number; paid: number; trial: number; expired: number }
    | undefined;
  const byPlan = (revenueRes!.results as { plan: string; orders: number; amount: number | null }[]).map((r) => ({
    plan: r.plan,
    orders: r.orders,
    amount: r.amount ?? 0,
  }));
  const slips = slipsRes!.results[0] as { n: number } | undefined;
  const free = freeRes!.results[0] as { n: number } | undefined;
  return {
    users: {
      total: summary?.total ?? 0,
      today: summary?.today ?? 0,
      month: summary?.month ?? 0,
      trial: summary?.trial ?? 0,
      paid: summary?.paid ?? 0,
      expired: summary?.expired ?? 0,
    },
    revenue: { month: byPlan.reduce((s, r) => s + r.amount, 0), orders: byPlan.reduce((s, r) => s + r.orders, 0), byPlan },
    slipsWaiting: slips?.n ?? 0,
    freeToday: free?.n ?? 0,
    trialDays,
  };
}

export function adminStatsRoutes<E extends { Bindings: Env }>(app: Hono<E>) {
  app.get('/admin/overview', async (c) => {
    const denied = await requireAdminToken(c, 'read');
    if (denied) return denied;
    logAdminAudit(c, 'overview.read');
    return c.json(await adminOverview(c.env), 200, noStore);
  });

  /**
   * Exam-set numbers for the admin set table: people who finished each set, and reports per
   * question, in the last `days` days (7, 30, 90; anything else = all time).
   */
  app.get('/admin/sets/stats', async (c) => {
    const denied = await requireAdminToken(c, 'read');
    if (denied) return denied;
    const d = Number(c.req.query('days'));
    const since = d === 7 || d === 30 || d === 90 ? Date.now() - d * 86_400_000 : 0;
    const [runs, reports] = await c.env.DB.batch([
      c.env.DB.prepare(`SELECT set_id AS id, COUNT(*) AS n FROM set_run WHERE finished_at >= ? GROUP BY +set_id`).bind(since),
      c.env.DB.prepare(`SELECT question_id AS id, COUNT(*) AS n FROM question_report WHERE created_at >= ? GROUP BY +question_id`).bind(since),
    ]);
    const map = (r: D1Result) => Object.fromEntries((r.results as { id: string; n: number }[]).map((x) => [x.id, x.n]));
    logAdminAudit(c, 'sets_stats.read', { days: d === 7 || d === 30 || d === 90 ? d : null });
    return c.json({ runs: map(runs!), reports: map(reports!) }, 200, noStore);
  });

  /** People who opened each lesson in the last `days` days (7, 30, 90; anything else = all time). */
  app.get('/admin/lessons/stats', async (c) => {
    const denied = await requireAdminToken(c, 'read');
    if (denied) return denied;
    const d = Number(c.req.query('days'));
    const since = d === 7 || d === 30 || d === 90 ? Date.now() - d * 86_400_000 : 0;
    const rows = await c.env.DB.prepare(`SELECT lesson_id AS id, COUNT(*) AS n FROM lesson_read WHERE read_at >= ? GROUP BY +lesson_id`).bind(since).all<{ id: string; n: number }>();
    logAdminAudit(c, 'lessons_stats.read', { days: d === 7 || d === 30 || d === 90 ? d : null });
    return c.json({ reads: Object.fromEntries(rows.results.map((r) => [r.id, r.n])) }, 200, noStore);
  });

  /** Spots taken per promo (key = PromoRun.id; "launch" = the single launch promo). */
  app.get('/admin/promos/usage', async (c) => {
    const denied = await requireAdminToken(c, 'read');
    if (denied) return denied;
    const rows = await c.env.DB.prepare(`SELECT COALESCE(promo_id, 'launch') AS id, COUNT(*) AS n FROM promo_claim WHERE kind = 'promo' GROUP BY promo_id`).all<{ id: string; n: number }>();
    logAdminAudit(c, 'promos_usage.read');
    return c.json({ taken: Object.fromEntries(rows.results.map((r) => [r.id, r.n])) }, 200, noStore);
  });
}
