import {
  type BillingStatus,
  currentYearPrice,
  LIST_PRICE,
  MONTH_LAUNCH_PRICE,
  PASS_DAYS,
  type PassPlan,
  yearTiers,
} from '@beeready/shared';
import { Hono } from 'hono';
import Stripe from 'stripe';

import type { Env } from './env';

/**
 * Paid access is a one-time pass (no auto-renew), bought through Stripe Checkout in payment mode:
 * a month pass (30 days) or a year pass (365 days). Card and PromptPay both work; the payment
 * methods come from the Stripe Dashboard (never `payment_method_types`), PromptPay needs THB and
 * the method switched on there. Launch prices live in packages/shared/src/billing.ts.
 * - The price is worked out here, from how many year passes are sold, and sent as inline price_data,
 *   so there are no Stripe products or prices to create or keep in step.
 * - The webhook grants the pass when the payment is really paid (PromptPay pays later: that arrives
 *   as checkout.session.async_payment_succeeded). Stripe's session ID is the pass ID, so a
 *   redelivered event cannot grant twice. Passes stack: a new one starts when the last one ends.
 * - `pass_sale` is an anonymous sales ledger (no user ID) the live seat counters read, so deleting
 *   an account does not give its launch-price seat back.
 * Buying is off (503) until STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET exist (env.ts).
 */

export function billingEnabled(env: Env): boolean {
  return !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);
}

/** Overridable in tests (the Workers test runtime cannot reach api.stripe.com). */
export const stripeFactory: { make: (key: string) => Stripe } = {
  make: (key) => new Stripe(key, { httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 2 }),
};

function stripeFor(env: Env): Stripe {
  return stripeFactory.make(env.STRIPE_SECRET_KEY!);
}

const DAY_MS = 86_400_000;

export interface BillingUser {
  id: string;
  email: string;
  name?: string | null;
  isAnonymous?: boolean | null;
}

/** Year passes sold so far (the anonymous ledger). */
export async function yearSold(env: Env): Promise<number> {
  return (await env.DB.prepare(`SELECT COUNT(*) AS n FROM pass_sale WHERE plan = 'year'`).first<{ n: number }>())?.n ?? 0;
}

/** When the user's latest pass ends (Unix ms), or null if they never had one. */
export async function passUntil(env: Env, userId: string): Promise<number | null> {
  return (await env.DB.prepare('SELECT MAX(expires_at) AS e FROM pass WHERE user_id = ?').bind(userId).first<{ e: number | null }>())?.e ?? null;
}

export async function pricing(env: Env, userId: string | null): Promise<BillingStatus> {
  const sold = await yearSold(env);
  return {
    enabled: billingEnabled(env),
    prices: {
      month: { list: LIST_PRICE.month, price: MONTH_LAUNCH_PRICE },
      year: { list: LIST_PRICE.year, price: currentYearPrice(sold), tiers: yearTiers(sold) },
    },
    passUntil: userId ? await passUntil(env, userId) : null,
  };
}

/** 8 lowercase letters derived from a key: stable for retries (Stripe needs identical parameters), random-looking. */
async function lettersFor(key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  return Array.from(digest.slice(0, 8), (b) => String.fromCharCode(97 + (b % 26))).join('');
}

const NAMES: Record<PassPlan, string> = {
  month: 'BeeReady พาสรายเดือน (30 วัน)',
  year: 'BeeReady พาสรายปี (365 วัน)',
};

export async function createCheckout(env: Env, user: BillingUser, plan: PassPlan): Promise<{ url: string; price: number } | { error: string; status: 400 | 502 }> {
  if (user.isAnonymous) return { error: 'account_required', status: 400 };
  const price = plan === 'year' ? currentYearPrice(await yearSold(env)) : MONTH_LAUNCH_PRICE;
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  // Same user, plan, price and ten minutes: Stripe returns the same session, so a double click makes one.
  const idempotencyKey = `beeready-pass-${user.id}-${plan}-${price}-${Math.floor(Date.now() / 600_000)}`;
  const metadata = { user_id: user.id, plan };
  const session = await stripeFor(env).checkout.sessions.create(
    {
      mode: 'payment',
      client_reference_id: user.id,
      customer_email: user.email,
      line_items: [
        { quantity: 1, price_data: { currency: 'thb', unit_amount: price * 100, product_data: { name: NAMES[plan] } } },
      ],
      metadata,
      payment_intent_data: { metadata },
      success_url: `${origin}/account?checkout=success`,
      cancel_url: `${origin}/account?checkout=cancel`,
      integration_identifier: `beeready_web_${await lettersFor(idempotencyKey)}`,
    } as Stripe.Checkout.SessionCreateParams,
    { idempotencyKey },
  );
  if (!session.url) return { error: 'no_checkout_url', status: 502 };
  return { url: session.url, price };
}

const PLANS: readonly string[] = ['month', 'year'];

/**
 * A paid Checkout session becomes a pass: one ledger row (always) and one pass row (if the account
 * still exists). All in one batch; both inserts ignore a repeat of the same session.
 */
export async function grantPass(env: Env, session: Stripe.Checkout.Session, now = Date.now()): Promise<'granted' | 'ignored' | 'duplicate' | 'no_user'> {
  if (session.mode !== 'payment' || session.payment_status !== 'paid') return 'ignored';
  const userId = session.client_reference_id ?? session.metadata?.user_id;
  const plan = session.metadata?.plan;
  if (!userId || !plan || !PLANS.includes(plan) || session.currency !== 'thb') return 'ignored';
  const amount = Math.round((session.amount_total ?? 0) / 100);
  const days = PASS_DAYS[plan as PassPlan];
  const [sale, res] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO pass_sale (id, plan, amount_thb, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`).bind(session.id, plan, amount, now),
    env.DB.prepare(
      `INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at)
       SELECT ?1, ?2, ?3, ?4, ?5,
         MAX(?5, COALESCE((SELECT MAX(expires_at) FROM pass WHERE user_id = ?2), 0)),
         MAX(?5, COALESCE((SELECT MAX(expires_at) FROM pass WHERE user_id = ?2), 0)) + ?6
       WHERE EXISTS (SELECT 1 FROM user WHERE id = ?2)
       ON CONFLICT (id) DO NOTHING`,
    ).bind(session.id, userId, plan, amount, now, days * DAY_MS),
  ]);
  if ((sale!.meta.changes ?? 0) === 0) return 'duplicate'; // a redelivery of a session already handled
  return (res!.meta.changes ?? 0) === 1 ? 'granted' : 'no_user';
}

export function billingRoutes<E extends { Bindings: Env }>(
  app: Hono<E>,
  requireUser: (c: import('hono').Context<E>, opts?: { fresh?: boolean }) => Promise<BillingUser | null>,
) {
  const noStore = { 'Cache-Control': 'private, no-store' };

  // Public prices and the live seat counters; the user's own pass end when signed in.
  app.get('/billing/status', async (c) => {
    const user = await requireUser(c);
    return c.json(await pricing(c.env, user && !user.isAnonymous ? user.id : null), 200, noStore);
  });

  app.post('/billing/checkout', async (c) => {
    if (!billingEnabled(c.env)) return c.json({ error: 'billing_off' }, 503, noStore);
    const user = await requireUser(c, { fresh: true });
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (!(await c.env.BILLING_LIMIT.limit({ key: user.id })).success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const body = (await c.req.json().catch(() => null)) as { plan?: unknown; userId?: unknown } | null;
    if (body?.plan !== 'month' && body?.plan !== 'year') return c.json({ error: 'invalid_plan' }, 400, noStore);
    // The page names the account it is showing; if the browser's session is another one by now, stop.
    if (typeof body.userId === 'string' && body.userId !== user.id) return c.json({ error: 'account_changed' }, 409, noStore);
    const result = await createCheckout(c.env, user, body.plan);
    if ('error' in result) return c.json({ error: result.error }, result.status, noStore);
    return c.json(result, 200, noStore);
  });

  // Stripe calls this, not a browser: no cookies, signature instead (and so no Origin check, see index.ts).
  app.post('/billing/webhook', async (c) => {
    if (!billingEnabled(c.env)) return c.json({ error: 'billing_off' }, 503, noStore);
    const signature = c.req.header('stripe-signature');
    if (!signature) return c.json({ error: 'bad_signature' }, 400, noStore);
    const raw = await c.req.text();
    let event: Stripe.Event;
    try {
      event = await stripeFor(c.env).webhooks.constructEventAsync(raw, signature, c.env.STRIPE_WEBHOOK_SECRET!, undefined, Stripe.createSubtleCryptoProvider());
    } catch {
      return c.json({ error: 'bad_signature' }, 400, noStore);
    }
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      try {
        const outcome = await grantPass(c.env, event.data.object as Stripe.Checkout.Session);
        console.log(JSON.stringify({ event: 'stripe_webhook', type: event.type, outcome }));
        // A payment for an account that is already gone needs a refund by hand (Stripe Dashboard).
        if (outcome === 'no_user') console.error(JSON.stringify({ event: 'pass_paid_for_missing_account', session: (event.data.object as { id: string }).id }));
      } catch (e) {
        // 500 makes Stripe retry later.
        console.error(JSON.stringify({ event: 'stripe_webhook_failed', type: event.type, error: String(e) }));
        return c.json({ error: 'retry' }, 500, noStore);
      }
    }
    return c.json({ received: true }, 200, noStore);
  });
}
