import { activePromo, type PromoKind, type PromoResponse } from '@beeready/shared';
import { type Context, Hono } from 'hono';

import type { BillingUser } from './billing';
import type { Env } from './env';
import { loadSettings, savedPromo } from './kru/settings';
import { isChoosing } from './signup-plan';

/**
 * Launch promo: the first PROMO_SPOTS sign-ups get full access free for PROMO_DAYS days (no card),
 * counted from their sign-up. After that, new sign-ups get the plain no-card trial. The claim
 * is made by the first visit of a signed-in account (GET /api/promo or /api/access), once per user,
 * in one D1 statement so two people cannot take the last spot. `ref` is the QR / link source tag
 * (https://beeready.ing/?ref=poster1) stored with the claim so scans can be counted.
 * Counts: SELECT ref, kind, COUNT(*) FROM promo_claim GROUP BY ref, kind.
 */
export const TRIAL_DAYS_AFTER_PROMO = 30;

/** Numbers saved in the admin win; else the Worker variables; else the built-ins. */
const DAY_MS = 86_400_000;
const REF_PATTERN = /^[a-z0-9_-]{1,40}$/;

function numberOf(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

/**
 * The free-period numbers at `now`. Once the admin saved a promo list, the promo running now (or
 * none: 0 spots) replaces the single launch promo; `promoId` tags its claims so each promo counts
 * its own spots (null = the launch promo).
 */
export function promoConfig(env: Env, now = Date.now()): { spots: number; days: number; trialDays: number; promoId: string | null } {
  const saved = savedPromo();
  if (saved?.promos) {
    const run = activePromo(saved, now);
    return { trialDays: saved.trialDays, spots: run?.spots ?? 0, days: run?.days ?? saved.days, promoId: run?.id ?? null };
  }
  if (saved) return { spots: saved.spots, days: saved.days, trialDays: saved.trialDays, promoId: null };
  return { trialDays: TRIAL_DAYS_AFTER_PROMO, spots: numberOf(env.PROMO_SPOTS, 1000), days: numberOf(env.PROMO_DAYS, 60), promoId: null };
}

export function cleanRef(ref: unknown): string | null {
  if (typeof ref !== 'string') return null;
  const r = ref.trim().toLowerCase();
  return REF_PATTERN.test(r) ? r : null;
}

type ClaimRow = { kind: PromoKind; expires_at: number };

export async function build(env: Env, userId: string | null, now: number): Promise<PromoResponse> {
  await loadSettings(env.DB);
  const { spots, days, trialDays, promoId } = promoConfig(env, now);
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(`SELECT COUNT(*) AS n FROM promo_claim WHERE kind = 'promo' AND promo_id IS ?`).bind(promoId),
  ];
  if (userId) stmts.push(env.DB.prepare('SELECT kind, expires_at FROM promo_claim WHERE user_id = ?').bind(userId));
  const results = await env.DB.batch(stmts);
  const taken = ((results[0]?.results[0] as { n: number } | undefined)?.n) ?? 0;
  const mine = (results[1]?.results[0] as ClaimRow | undefined) ?? null;
  return {
    spots,
    left: Math.max(0, spots - taken),
    days,
    trialDays,
    mine: mine ? { kind: mine.kind, expiresAt: mine.expires_at, active: mine.expires_at > now } : null,
  };
}

export async function hasClaim(env: Env, userId: string): Promise<boolean> {
  return (await env.DB.prepare('SELECT 1 FROM promo_claim WHERE user_id = ?').bind(userId).first()) !== null;
}

/**
 * The user's free period, created on first sight: a promo spot if any is left (60 days counted from sign-up; an account older than that gets the trial), else the no-card trial.
 * Only for a signed-in account that still exists (a claim racing an account deletion adds nothing).
 */
export async function ensureClaim(env: Env, userId: string, ref: string | null, now: number): Promise<boolean> {
  const [claimRes, pickRes, passRes] = await env.DB.batch([
    env.DB.prepare('SELECT 1 FROM promo_claim WHERE user_id = ?').bind(userId),
    env.DB.prepare('SELECT plan, created_at, free_at FROM signup_plan WHERE user_id = ?').bind(userId),
    env.DB.prepare('SELECT MAX(expires_at) AS e FROM pass WHERE user_id = ? AND revoked_at IS NULL').bind(userId),
  ]);
  // Fast path: returning users already have a claim row, avoiding 2 D1 writes and the COUNT scan.
  if (claimRes?.results.length) return false;
  const pickRow = (pickRes?.results[0] as { plan: 'month' | 'year'; created_at: number; free_at: number | null } | undefined) ?? null;
  const pick = pickRow ? { plan: pickRow.plan, createdAt: pickRow.created_at, freeAt: pickRow.free_at } : null;
  const paidUntil = ((passRes?.results[0] as { e: number | null } | undefined)?.e) ?? 0;
  // Someone who picked a paid package (awaiting payment or already paid) with free_at IS NULL must not consume a promo spot (WSEC-22).
  if (pick && pick.freeAt === null && (paidUntil > now || isChoosing(env, pick, false))) return false;
  await loadSettings(env.DB);
  const { spots, days, trialDays, promoId } = promoConfig(env, now);
  const promo = await env.DB.prepare(
    `INSERT INTO promo_claim (user_id, kind, ref, claimed_at, expires_at, promo_id)
     SELECT ?1, 'promo', ?2, ?3, (SELECT created_at FROM user WHERE id = ?1) + ?4, ?6
     WHERE (SELECT COUNT(*) FROM promo_claim WHERE kind = 'promo' AND promo_id IS ?6) < ?5
       AND (SELECT created_at FROM user WHERE id = ?1) + ?4 > ?3
     ON CONFLICT (user_id) DO NOTHING`,
  )
    .bind(userId, ref, now, days * DAY_MS, spots, promoId)
    .run();
  if ((promo.meta.changes ?? 0) > 0) return true;
  const trial = await env.DB.prepare(
    `INSERT INTO promo_claim (user_id, kind, ref, claimed_at, expires_at)
     SELECT ?1, 'trial', ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?1) ON CONFLICT (user_id) DO NOTHING`,
  )
    .bind(userId, ref, now, now + trialDays * DAY_MS)
    .run();
  return (trial.meta.changes ?? 0) > 0;
}

export function promoRoutes<E extends { Bindings: Env }>(
  app: Hono<E>,
  requireUser: (c: Context<E>, opts?: { fresh?: boolean }) => Promise<BillingUser | null>,
) {
  const noStore = { 'Cache-Control': 'private, no-store' };

  app.get('/promo', async (c) => {
    const user = await requireUser(c);
    // The page says which account it shows (or `guest=1` for a signed-out view); another session shows nothing private.
    const shown = c.req.query('userId');
    const guestView = c.req.query('guest') === '1';
    const mismatch = (!!user && !!shown && shown !== user.id) || guestView;
    const signedIn = user && !user.isAnonymous && !mismatch ? user.id : null;
    const now = Date.now();
    const initial = await build(c.env, signedIn, now);
    if (signedIn && c.req.header('sec-fetch-site') !== 'cross-site' && initial.mine === null) {
      const fresh = await requireUser(c, { fresh: true });
      if (fresh && !fresh.isAnonymous && fresh.id === signedIn) {
        if (await ensureClaim(c.env, fresh.id, cleanRef(c.req.query('ref')), now)) {
          return c.json(await build(c.env, signedIn, now), 200, noStore);
        }
      }
    }
    return c.json(initial, 200, noStore);
  });
}
