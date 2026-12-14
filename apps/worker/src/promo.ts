import type { PromoKind, PromoResponse } from '@beeready/shared';
import { type Context, Hono } from 'hono';

import type { BillingUser } from './billing';
import type { Env } from './env';

/**
 * Launch promo: the first PROMO_SPOTS sign-ups get full access free for PROMO_DAYS days (no card).
 * After that, a claim gives the plain 7-day no-card trial. One claim per user, taken in one D1
 * statement so two people cannot take the last spot. `ref` is the QR / link source tag
 * (https://beeready.formulal.cc/?ref=poster1) stored with the claim so scans can be counted.
 * Counts: SELECT ref, kind, COUNT(*) FROM promo_claim GROUP BY ref, kind.
 */
export const TRIAL_DAYS_AFTER_PROMO = 7;
const DAY_MS = 86_400_000;
const REF_PATTERN = /^[a-z0-9_-]{1,40}$/;

function numberOf(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function promoConfig(env: Env): { spots: number; days: number } {
  return { spots: numberOf(env.PROMO_SPOTS, 1000), days: numberOf(env.PROMO_DAYS, 60) };
}

export function cleanRef(ref: unknown): string | null {
  if (typeof ref !== 'string') return null;
  const r = ref.trim().toLowerCase();
  return REF_PATTERN.test(r) ? r : null;
}

type ClaimRow = { kind: PromoKind; expires_at: number };

async function build(env: Env, userId: string | null, now: number): Promise<PromoResponse> {
  const { spots, days } = promoConfig(env);
  const taken = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM promo_claim WHERE kind = 'promo'`).first<{ n: number }>())?.n ?? 0;
  const mine = userId ? await env.DB.prepare('SELECT kind, expires_at FROM promo_claim WHERE user_id = ?').bind(userId).first<ClaimRow>() : null;
  return {
    spots,
    left: Math.max(0, spots - taken),
    days,
    trialDays: TRIAL_DAYS_AFTER_PROMO,
    mine: mine ? { kind: mine.kind, expiresAt: mine.expires_at, active: mine.expires_at > now } : null,
  };
}

export function promoRoutes<E extends { Bindings: Env }>(
  app: Hono<E>,
  requireUser: (c: Context<E>, opts?: { fresh?: boolean }) => Promise<BillingUser | null>,
) {
  const noStore = { 'Cache-Control': 'private, no-store' };

  app.get('/promo', async (c) => {
    const user = await requireUser(c);
    // The page says which account it shows; if the session is another one, return nothing private.
    const shown = c.req.query('userId');
    const guestView = c.req.query('guest') === '1'; // a signed-out page shows availability only
    const mismatch = (!!user && !!shown && shown !== user.id) || guestView;
    return c.json(await build(c.env, user && !user.isAnonymous && !mismatch ? user.id : null, Date.now()), 200, noStore);
  });

  app.post('/promo/claim', async (c) => {
    const user = await requireUser(c, { fresh: true });
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (user.isAnonymous) return c.json({ error: 'account_required' }, 400, noStore);
    if (!(await c.env.BILLING_LIMIT.limit({ key: user.id })).success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const body = (await c.req.json().catch(() => null)) as { ref?: unknown; userId?: unknown } | null;
    if (typeof body?.userId === 'string' && body.userId !== user.id) return c.json({ error: 'account_changed' }, 409, noStore);
    const ref = cleanRef(body?.ref);
    const { spots, days } = promoConfig(c.env);
    const now = Date.now();
    // One statement: a promo spot if any is left, else nothing (then the 7-day trial below).
    const promo = await c.env.DB.prepare(
      `INSERT INTO promo_claim (user_id, kind, ref, claimed_at, expires_at)
       SELECT ?1, 'promo', ?2, ?3, ?4
       WHERE (SELECT COUNT(*) FROM promo_claim WHERE kind = 'promo') < ?5
         AND EXISTS (SELECT 1 FROM user WHERE id = ?1)
       ON CONFLICT (user_id) DO NOTHING`,
    )
      .bind(user.id, ref, now, now + days * DAY_MS, spots)
      .run();
    if ((promo.meta.changes ?? 0) === 0) {
      await c.env.DB.prepare(
        // Only for a user that still exists: a claim racing an account deletion must not leave an orphan row.
        `INSERT INTO promo_claim (user_id, kind, ref, claimed_at, expires_at)
         SELECT ?1, 'trial', ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?1) ON CONFLICT (user_id) DO NOTHING`,
      )
        .bind(user.id, ref, now, now + TRIAL_DAYS_AFTER_PROMO * DAY_MS)
        .run();
    }
    return c.json(await build(c.env, user.id, now), 200, noStore);
  });
}
