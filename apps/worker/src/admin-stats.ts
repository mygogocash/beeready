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

export async function requireAdminToken<E extends { Bindings: Env }>(c: Context<E>): Promise<Response | null> {
  const token = c.env.SETTINGS_WRITE_TOKEN;
  if (!token) return c.json({ error: 'not_found' }, 404, noStore);
  if (!(await tokenMatches(c.req.header('authorization'), token))) return c.json({ error: 'unauthorized' }, 401, noStore);
  return null;
}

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
  const [users, plans, revenue, slips, free] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS total, SUM(created_at >= ?1) AS today, SUM(created_at >= ?2) AS month
         FROM user WHERE COALESCE(is_anonymous, 0) = 0`,
      )
      .bind(day, month)
      .first<{ total: number; today: number | null; month: number | null }>(),
    db
      .prepare(
        `SELECT SUM(p.e IS NOT NULL) AS paid,
                SUM(p.e IS NULL AND u.created_at >= ?2) AS trial,
                SUM(p.e IS NULL AND u.created_at < ?2) AS expired
         FROM user u
         LEFT JOIN (SELECT user_id, MAX(expires_at) AS e FROM pass WHERE revoked_at IS NULL AND plan != 'grant' AND expires_at > ?1 GROUP BY user_id) p
           ON p.user_id = u.id
         WHERE COALESCE(u.is_anonymous, 0) = 0`,
      )
      .bind(now, trialFrom)
      .first<{ paid: number | null; trial: number | null; expired: number | null }>(),
    db
      .prepare(`SELECT plan, COUNT(*) AS orders, SUM(amount_thb) AS amount FROM pass WHERE created_at >= ?1 AND revoked_at IS NULL AND plan != 'grant' GROUP BY plan`)
      .bind(month)
      .all<{ plan: string; orders: number; amount: number }>(),
    db.prepare(`SELECT COUNT(*) AS n FROM pp_order WHERE status = 'review'`).first<{ n: number }>(),
    db.prepare(`SELECT COUNT(*) AS n FROM free_play WHERE round = ?1`).bind(roundAt(now)).first<{ n: number }>(),
  ]);
  const byPlan = (revenue.results ?? []).map((r) => ({ plan: r.plan, orders: r.orders, amount: r.amount ?? 0 }));
  return {
    users: {
      total: users?.total ?? 0,
      today: users?.today ?? 0,
      month: users?.month ?? 0,
      trial: plans?.trial ?? 0,
      paid: plans?.paid ?? 0,
      expired: plans?.expired ?? 0,
    },
    revenue: { month: byPlan.reduce((s, r) => s + r.amount, 0), orders: byPlan.reduce((s, r) => s + r.orders, 0), byPlan },
    slipsWaiting: slips?.n ?? 0,
    freeToday: free?.n ?? 0,
    trialDays,
  };
}

export function adminStatsRoutes<E extends { Bindings: Env }>(app: Hono<E>) {
  app.get('/admin/overview', async (c) => {
    const denied = await requireAdminToken(c);
    if (denied) return denied;
    return c.json(await adminOverview(c.env), 200, noStore);
  });

  /**
   * Exam-set numbers for the admin set table: people who finished each set, and reports per
   * question, in the last `days` days (7, 30, 90; anything else = all time).
   */
  app.get('/admin/sets/stats', async (c) => {
    const denied = await requireAdminToken(c);
    if (denied) return denied;
    const d = Number(c.req.query('days'));
    const since = d === 7 || d === 30 || d === 90 ? Date.now() - d * 86_400_000 : 0;
    const [runs, reports] = await c.env.DB.batch([
      c.env.DB.prepare(`SELECT set_id AS id, COUNT(*) AS n FROM set_run WHERE finished_at >= ? GROUP BY set_id`).bind(since),
      c.env.DB.prepare(`SELECT question_id AS id, COUNT(*) AS n FROM question_report WHERE created_at >= ? GROUP BY question_id`).bind(since),
    ]);
    const map = (r: D1Result) => Object.fromEntries((r.results as { id: string; n: number }[]).map((x) => [x.id, x.n]));
    return c.json({ runs: map(runs!), reports: map(reports!) }, 200, noStore);
  });

  /** People who opened each lesson in the last `days` days (7, 30, 90; anything else = all time). */
  app.get('/admin/lessons/stats', async (c) => {
    const denied = await requireAdminToken(c);
    if (denied) return denied;
    const d = Number(c.req.query('days'));
    const since = d === 7 || d === 30 || d === 90 ? Date.now() - d * 86_400_000 : 0;
    const rows = await c.env.DB.prepare(`SELECT lesson_id AS id, COUNT(*) AS n FROM lesson_read WHERE read_at >= ? GROUP BY lesson_id`).bind(since).all<{ id: string; n: number }>();
    return c.json({ reads: Object.fromEntries(rows.results.map((r) => [r.id, r.n])) }, 200, noStore);
  });

  /** Spots taken per promo (key = PromoRun.id; "launch" = the single launch promo). */
  app.get('/admin/promos/usage', async (c) => {
    const denied = await requireAdminToken(c);
    if (denied) return denied;
    const rows = await c.env.DB.prepare(`SELECT COALESCE(promo_id, 'launch') AS id, COUNT(*) AS n FROM promo_claim WHERE kind = 'promo' GROUP BY promo_id`).all<{ id: string; n: number }>();
    return c.json({ taken: Object.fromEntries(rows.results.map((r) => [r.id, r.n])) }, 200, noStore);
  });
}
