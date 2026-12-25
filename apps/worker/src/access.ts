import { type AccessResponse, FREE_DAILY_QUESTIONS, bangkokDay } from '@beeready/shared';
import type { Context, Hono } from 'hono';

import { type BillingUser } from './billing';
import type { Env } from './env';
import { cleanRef, ensureClaim, hasClaim } from './promo';
import { isChoosing } from './signup-plan';

/**
 * What a learner may do. Full access comes from a pass, or from the free period (launch promo or
 * trial) that starts with their account. Without it: FREE_DAILY_QUESTIONS questions a day, and the
 * full mock exams and the analysis are locked. With PAYWALL off (the default) nobody is limited.
 * Guests (no account) have no free period, so they get the free tier once the paywall is on.
 * Enforced where answers are saved (POST /api/attempts, index.ts); the app shows the state.
 */
export function paywallOn(env: Env): boolean {
  return env.PAYWALL === 'on';
}

export interface AccessInput {
  env: Env;
  user: BillingUser | null;
  now: number;
  /** Questions answered today; read lazily because it asks the user's Durable Object. */
  usedToday: () => Promise<number>;
}

export async function accessOf({ env, user, now, usedToday }: AccessInput): Promise<AccessResponse> {
  const open: AccessResponse = {
    entitled: true,
    source: 'open',
    until: null,
    dailyLimit: FREE_DAILY_QUESTIONS,
    usedToday: 0,
    mocksLocked: false,
    analysisLocked: false,
  };
  if (!paywallOn(env)) return open;
  if (!user || user.isAnonymous) {
    const used = await usedToday();
    return { dailyLimit: FREE_DAILY_QUESTIONS, usedToday: used, entitled: false, source: 'free', until: null, mocksLocked: true, analysisLocked: true };
  }
  const [used, [passRes, claimRes, pickRes]] = await Promise.all([
    usedToday(),
    env.DB.batch([
      env.DB.prepare('SELECT MAX(expires_at) AS e FROM pass WHERE user_id = ? AND revoked_at IS NULL').bind(user.id),
      env.DB.prepare('SELECT kind, expires_at FROM promo_claim WHERE user_id = ?').bind(user.id),
      env.DB.prepare('SELECT plan, created_at, free_at FROM signup_plan WHERE user_id = ?').bind(user.id),
    ]),
  ]);
  const base = { dailyLimit: FREE_DAILY_QUESTIONS, usedToday: used };
  const pass = ((passRes?.results[0] as { e: number | null } | undefined)?.e) ?? null;
  if (pass && pass > now) return { ...base, entitled: true, source: 'pass', until: pass, mocksLocked: false, analysisLocked: false };
  const claim = (claimRes?.results[0] as { kind: 'promo' | 'trial'; expires_at: number } | undefined) ?? null;
  const pickRow = (pickRes?.results[0] as { plan: 'month' | 'year'; created_at: number; free_at: number | null } | undefined) ?? null;
  const pick = pickRow ? { plan: pickRow.plan, createdAt: pickRow.created_at, freeAt: pickRow.free_at } : null;
  if (claim && claim.expires_at > now && !isChoosing(env, pick, false)) {
    return { ...base, entitled: true, source: claim.kind, until: claim.expires_at, mocksLocked: false, analysisLocked: false };
  }
  return { ...base, entitled: false, source: 'free', until: null, mocksLocked: true, analysisLocked: true };
}

export function accessRoutes<E extends { Bindings: Env }>(
  app: Hono<E>,
  requireUser: (c: Context<E>, opts?: { fresh?: boolean }) => Promise<BillingUser | null>,
  usedTodayOf: (c: Context<E>, userId: string, day: string) => Promise<number>,
) {
  app.get('/access', async (c) => {
    const user = await requireUser(c);
    const noStore = { 'Cache-Control': 'private, no-store' };
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    const now = Date.now();
    const shown = c.req.query('userId');
    if (shown && shown !== user.id) return c.json({ error: 'account_changed' }, 409, noStore);
    // Opening the app signed in starts the free period (once), tagged with the link it came from.
    if (!user.isAnonymous && c.req.header('sec-fetch-site') !== 'cross-site' && !(await hasClaim(c.env, user.id))) {
      const fresh = await requireUser(c, { fresh: true });
      if (fresh && !fresh.isAnonymous && fresh.id === user.id) {
        await ensureClaim(c.env, fresh.id, cleanRef(c.req.query('ref')), now);
      }
    }
    return c.json(await accessOf({ env: c.env, user, now, usedToday: () => usedTodayOf(c, user.id, bangkokDay(now)) }), 200, noStore);
  });
}
