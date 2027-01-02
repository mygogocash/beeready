import type { PassPlan } from '@beeready/shared';
import { type Context, Hono } from 'hono';

import { billingEnabled, type BillingUser } from './billing';
import type { Env } from './env';
import { readJsonLimited } from './http';

/**
 * The plan a new account picked on a package card (L, 2026-12-23). While payment is open, an account with a
 * pick and no pass has no free trial and no promo: the app sends it to pay for that plan, or it can choose the
 * free trial instead (then the trial counts from that moment). While payment is off the pick is ignored, so
 * nobody is left with neither a trial nor a way to pay. Accounts that exist already keep their trial: a pick is
 * accepted only from an account made in the last two hours.
 */
export const SIGNUP_PICK_WINDOW_MS = 2 * 3_600_000;

export interface SignupPick {
  plan: PassPlan;
  createdAt: number;
  /** When the account chose the free trial instead; null while it is still to pay. */
  freeAt: number | null;
}

export async function signupPick(env: Env, userId: string): Promise<SignupPick | null> {
  const r = await env.DB.prepare('SELECT plan, created_at, free_at FROM signup_plan WHERE user_id = ?').bind(userId).first<{ plan: PassPlan; created_at: number; free_at: number | null }>();
  return r ? { plan: r.plan, createdAt: r.created_at, freeAt: r.free_at } : null;
}

/** True when this account is waiting to pay for its pick: no free period of any kind until it pays or picks free. */
export function isChoosing(env: Env, pick: SignupPick | null, paid: boolean): pick is SignupPick {
  return !!pick && pick.freeAt === null && !paid && billingEnabled(env);
}

export function signupPlanRoutes<E extends { Bindings: Env }>(
  app: Hono<E>,
  requireUser: (c: Context<E>, opts?: { fresh?: boolean }) => Promise<BillingUser | null>,
) {
  const noStore = { 'Cache-Control': 'private, no-store' };

  /** Body { plan: 'month' | 'year' | 'free' }: remember the pick, or switch to the free trial. */
  app.post('/billing/signup-plan', async (c) => {
    const user = await requireUser(c, { fresh: true });
    if (!user || user.isAnonymous) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (!(await c.env.BILLING_LIMIT.limit({ key: `signup-plan:${user.id}` })).success) {
      return c.json({ error: 'too_many_requests' }, 429, noStore);
    }
    if (!billingEnabled(c.env)) return c.json({ ok: true, active: false }, 200, noStore);
    const parsed = await readJsonLimited<{ plan?: unknown }>(c.req.raw, 4096);
    if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'bad_plan' }, parsed.tooLarge ? 413 : 400, noStore);
    const plan = parsed.data?.plan;
    if (plan !== 'free' && plan !== 'month' && plan !== 'year') return c.json({ error: 'bad_plan' }, 400, noStore);
    const now = Date.now();
    if (plan === 'free') {
      await c.env.DB.prepare('UPDATE signup_plan SET free_at = ? WHERE user_id = ? AND free_at IS NULL').bind(now, user.id).run();
      return c.json({ ok: true, active: false }, 200, noStore);
    }
    const [pickRes, passRes, userRes] = await c.env.DB.batch([
      c.env.DB.prepare('SELECT plan, created_at, free_at FROM signup_plan WHERE user_id = ?').bind(user.id),
      c.env.DB.prepare('SELECT MAX(expires_at) AS e FROM pass WHERE user_id = ? AND revoked_at IS NULL').bind(user.id),
      c.env.DB.prepare('SELECT created_at FROM user WHERE id = ?').bind(user.id),
    ]);
    const mine = (pickRes?.results[0] as { plan: PassPlan; created_at: number; free_at: number | null } | undefined) ?? null;
    if (mine) return c.json({ ok: true, active: mine.free_at === null }, 200, noStore);
    const paid = (((passRes?.results[0] as { e: number | null } | undefined)?.e) ?? 0) > now;
    const row = (userRes?.results[0] as { created_at: number } | undefined) ?? null;
    if (paid || !row || now - row.created_at > SIGNUP_PICK_WINDOW_MS) return c.json({ ok: true, active: false }, 200, noStore);
    await c.env.DB.prepare('INSERT INTO signup_plan (user_id, plan, created_at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?1) ON CONFLICT (user_id) DO NOTHING').bind(user.id, plan, now).run();
    return c.json({ ok: true, active: true }, 200, noStore);
  });
}
