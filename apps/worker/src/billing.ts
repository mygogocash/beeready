import type { BillingPlan, BillingStatus } from '@beeready/shared';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { Hono } from 'hono';
import Stripe from 'stripe';

import { billing } from './db/schema';
import type { Env } from './env';

/**
 * Stripe billing: hosted Checkout in subscription mode (monthly or yearly plan, 7-day trial with a
 * card on file), the customer portal for cancel / card / invoices, and a webhook that keeps the
 * `billing` table in step. Following Stripe's integration plan for this app:
 * - the Worker never trusts an event payload: it retrieves the subscription from Stripe by ID and
 *   stores that, so late, duplicate or out-of-order events cannot leave stale state;
 * - each event ID is recorded in the same D1 batch that applies it;
 * - the Stripe customer is created with an idempotency key per user, so a retry cannot make two.
 * Billing is off (503) until all four secrets in env.ts exist. Test with a Stripe sandbox key.
 */

export const TRIAL_DAYS = 7;
export type Plan = BillingPlan;
/** Subscription statuses that grant access (past_due keeps it while Stripe retries the card). */
const ENTITLED = new Set(['trialing', 'active', 'past_due']);
/** Statuses where a new Checkout must not start: the user already has a subscription to manage. */
const LIVE = new Set(['trialing', 'active', 'past_due', 'unpaid', 'incomplete']);

export function billingEnabled(env: Env): boolean {
  return !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.STRIPE_PRICE_MONTHLY && env.STRIPE_PRICE_YEARLY);
}

/** Overridable in tests (the Workers test runtime cannot reach api.stripe.com). */
export const stripeFactory: { make: (key: string) => Stripe } = {
  make: (key) => new Stripe(key, { httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 2 }),
};

function stripeFor(env: Env): Stripe {
  return stripeFactory.make(env.STRIPE_SECRET_KEY!);
}

function planOf(env: Env, priceId: string | null | undefined): Plan | null {
  if (!priceId) return null;
  if (priceId === env.STRIPE_PRICE_MONTHLY) return 'monthly';
  if (priceId === env.STRIPE_PRICE_YEARLY) return 'yearly';
  return null;
}

type Row = typeof billing.$inferSelect;

export function statusOf(env: Env, row: Row | undefined | null, prices: BillingStatus['prices'], now = Date.now()): BillingStatus {
  const status = row?.status ?? null;
  const periodEnd = row?.currentPeriodEnd ?? null;
  // A trial or paid period that has run out with no renewal event yet is not access.
  const live = !!status && ENTITLED.has(status) && (periodEnd === null || periodEnd * 1000 > now - 3 * 86_400_000);
  return {
    enabled: true,
    entitled: live,
    status,
    plan: planOf(env, row?.priceId),
    trialEnd: row?.trialEnd ?? null,
    currentPeriodEnd: periodEnd,
    cancelAtPeriodEnd: !!row?.cancelAtPeriodEnd,
    prices,
  };
}

/** 8 lowercase letters derived from a key: stable for retries (Stripe needs identical parameters), random-looking. */
async function lettersFor(key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  return Array.from(digest.slice(0, 8), (b) => String.fromCharCode(97 + (b % 26))).join('');
}

/** True if Stripe no longer has this customer (deleted, or never existed). */
async function customerGone(stripe: Stripe, id: string): Promise<boolean> {
  try {
    const c = await stripe.customers.retrieve(id);
    return !!(c as { deleted?: boolean }).deleted;
  } catch (e) {
    if ((e as { code?: string }).code === 'resource_missing') return true;
    throw e;
  }
}

/** Stripe customer for this user: reuse the stored one, else create one (idempotent per user). */
async function ensureCustomer(env: Env, stripe: Stripe, user: { id: string; email: string; name?: string | null }): Promise<string> {
  const db = drizzle(env.DB);
  const existing = await db.select().from(billing).where(eq(billing.userId, user.id)).get();
  if (existing && !(await customerGone(stripe, existing.stripeCustomerId))) return existing.stripeCustomerId;
  // No customer yet, or the stored one was erased at Stripe (an interrupted account deletion): make a fresh one.
  const customer = await stripe.customers.create(
    { email: user.email, name: user.name || undefined, metadata: { user_id: user.id } },
    { idempotencyKey: existing ? `beeready-customer-${user.id}-after-${existing.stripeCustomerId}` : `beeready-customer-${user.id}` },
  );
  if (existing) {
    await env.DB.prepare('UPDATE billing SET stripe_customer_id = ?, stripe_subscription_id = NULL, status = NULL, price_id = NULL, trial_end = NULL, current_period_end = NULL, cancel_at_period_end = 0, updated_at = ? WHERE user_id = ? AND stripe_customer_id = ?')
      .bind(customer.id, Date.now(), user.id, existing.stripeCustomerId)
      .run();
    return (await db.select().from(billing).where(eq(billing.userId, user.id)).get())!.stripeCustomerId;
  }
  await env.DB.prepare('INSERT INTO billing (user_id, stripe_customer_id, updated_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO NOTHING')
    .bind(user.id, customer.id, Date.now())
    .run();
  const row = await db.select().from(billing).where(eq(billing.userId, user.id)).get();
  return row!.stripeCustomerId;
}

export interface BillingUser {
  id: string;
  email: string;
  name?: string | null;
  isAnonymous?: boolean | null;
}

/** Prices change rarely: keep what Stripe said for 10 minutes in this isolate. */
const priceCache = new Map<string, { at: number; amount: number | null }>();
const PRICE_TTL_MS = 600_000;

async function amountOf(env: Env, priceId: string): Promise<number | null> {
  const hit = priceCache.get(priceId);
  if (hit && Date.now() - hit.at < PRICE_TTL_MS) return hit.amount;
  let amount: number | null = null;
  try {
    const price = await stripeFor(env).prices.retrieve(priceId);
    // THB has two decimals in Stripe (satang); the app shows whole baht.
    amount = price.unit_amount === null || price.currency !== 'thb' ? null : Math.round(price.unit_amount / 100);
  } catch (e) {
    console.warn(JSON.stringify({ event: 'billing_price_failed', error: String(e) }));
    return null;
  }
  priceCache.set(priceId, { at: Date.now(), amount });
  return amount;
}

export function resetPriceCache(): void {
  priceCache.clear();
}

export async function getStatus(env: Env, userId: string): Promise<BillingStatus> {
  const [row, monthly, yearly] = await Promise.all([
    drizzle(env.DB).select().from(billing).where(eq(billing.userId, userId)).get(),
    amountOf(env, env.STRIPE_PRICE_MONTHLY!),
    amountOf(env, env.STRIPE_PRICE_YEARLY!),
  ]);
  return statusOf(env, row, { monthly, yearly });
}

export async function createCheckout(env: Env, user: BillingUser, plan: Plan): Promise<{ url: string } | { error: string; status: 400 | 409 | 502 }> {
  if (user.isAnonymous || !user.email) return { error: 'account_required', status: 400 };
  const stripe = stripeFor(env);
  const customerId = await ensureCustomer(env, stripe, user);
  const row = await drizzle(env.DB).select().from(billing).where(eq(billing.userId, user.id)).get();
  if (row?.status && LIVE.has(row.status)) return { error: 'already_subscribed', status: 409 };
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const price = plan === 'yearly' ? env.STRIPE_PRICE_YEARLY! : env.STRIPE_PRICE_MONTHLY!;
  const idempotencyKey = `beeready-checkout-${user.id}-${customerId}-${plan}-${Math.floor(Date.now() / 1_800_000)}`;
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: customerId,
    client_reference_id: user.id,
    line_items: [{ price, quantity: 1 }],
    // Card on file, then 7 days free; Stripe converts to paid at the end unless cancelled.
    subscription_data: { trial_period_days: TRIAL_DAYS, metadata: { user_id: user.id } },
    success_url: `${origin}/account?checkout=success`,
    cancel_url: `${origin}/account?checkout=cancel`,
    integration_identifier: `beeready_web_${await lettersFor(idempotencyKey)}`,
    // Same user, plan and half hour: Stripe returns the same session, so a double click or two tabs
    // cannot start two subscriptions (different plans in the same half hour are caught by the webhook).
  } as Stripe.Checkout.SessionCreateParams, { idempotencyKey });
  if (!session.url) return { error: 'no_checkout_url', status: 502 };
  return { url: session.url };
}

export async function createPortal(env: Env, userId: string): Promise<{ url: string } | { error: string; status: 404 }> {
  const row = await drizzle(env.DB).select().from(billing).where(eq(billing.userId, userId)).get();
  if (!row) return { error: 'no_customer', status: 404 };
  const stripe = stripeFor(env);
  if (await customerGone(stripe, row.stripeCustomerId)) return { error: 'no_customer', status: 404 };
  const session = await stripe.billingPortal.sessions.create({
    customer: row.stripeCustomerId,
    return_url: `${new URL(env.BETTER_AUTH_URL).origin}/account`,
  });
  return { url: session.url };
}

/**
 * Before an account is deleted: end every live subscription of the user's Stripe customer, so
 * nobody is billed afterwards. It asks Stripe (not only the stored subscription ID, which a webhook
 * may not have saved yet) and does not depend on the price secrets, only on the key. Throws if it
 * cannot be sure, which stops the deletion.
 */
export async function cancelForDeletion(env: Env, userId: string): Promise<void> {
  const row = await drizzle(env.DB).select().from(billing).where(eq(billing.userId, userId)).get();
  if (!row && !env.STRIPE_SECRET_KEY) return; // billing never configured: nothing can exist at Stripe
  if (!env.STRIPE_SECRET_KEY) throw new Error('billing: user has a Stripe customer but the key is missing');
  const stripe = stripeFor(env);
  let customerId = row?.stripeCustomerId;
  if (!customerId) {
    // No row: a Checkout attempt may have created the customer and stopped before saving the mapping. Find it by metadata.
    // Best effort: a learner who never started billing has nothing there, so a Stripe outage must not block their deletion.
    try {
      const found = await stripe.customers.search({ query: `metadata['user_id']:'${userId.replace(/['\\]/g, '')}'`, limit: 1 });
      customerId = found.data[0]?.id;
    } catch (e) {
      console.warn(JSON.stringify({ event: 'account_delete_customer_search_failed', error: String(e) }));
    }
    if (!customerId) return;
  }
  // No status filter: Stripe then lists every subscription that is not already cancelled. Read all pages.
  let startingAfter: string | undefined;
  for (;;) {
    const page = await stripe.subscriptions.list({ customer: customerId, limit: 100, ...(startingAfter ? { starting_after: startingAfter } : {}) });
    for (const sub of page.data) {
      if (sub.status === 'canceled' || sub.status === 'incomplete_expired') continue;
      try {
        await stripe.subscriptions.cancel(sub.id);
      } catch (e) {
        // Already cancelled on Stripe's side is fine; anything else must stop the deletion.
        if ((e as { code?: string }).code !== 'resource_missing') throw e;
      }
    }
    if (!page.has_more || page.data.length === 0) break;
    startingAfter = page.data[page.data.length - 1]!.id;
  }
  // Erase the processor-side copy too (email, name, user ID on the Stripe customer). Stripe keeps invoices/tax records it must.
  try {
    await stripe.customers.del(customerId);
  } catch (e) {
    if ((e as { code?: string }).code !== 'resource_missing') throw e;
  }
}

/** The subscription ID an event is about, or null if it is about none. */
function subscriptionIdOf(event: Stripe.Event): string | null {
  const obj = event.data.object as unknown as Record<string, unknown>;
  switch (event.type) {
    case 'checkout.session.completed': {
      const sub = obj.subscription;
      return typeof sub === 'string' ? sub : ((sub as { id?: string } | null)?.id ?? null);
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return typeof obj.id === 'string' ? obj.id : null;
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const parent = obj.parent as { subscription_details?: { subscription?: unknown } } | null | undefined;
      const sub = parent?.subscription_details?.subscription ?? obj.subscription;
      return typeof sub === 'string' ? sub : ((sub as { id?: string } | null)?.id ?? null);
    }
    default:
      return null;
  }
}

/** Latest period end across items (newer API versions keep it per item). */
function periodEndOf(sub: Stripe.Subscription): number | null {
  const ends = (sub.items?.data ?? []).map((i) => (i as unknown as { current_period_end?: number }).current_period_end).filter((n): n is number => typeof n === 'number');
  if (ends.length) return Math.max(...ends);
  const legacy = (sub as unknown as { current_period_end?: number }).current_period_end;
  return typeof legacy === 'number' ? legacy : null;
}

/**
 * Retrieves the subscription from Stripe and stores it, with the event ID, in one D1 batch. The
 * user is found by the Stripe customer we created (not by anything in the event), and the
 * subscription's own metadata must agree. Throws (so Stripe retries) if the customer is unknown.
 */
async function applyEvent(env: Env, stripe: Stripe, event: Stripe.Event): Promise<'applied' | 'ignored'> {
  const markEvent = env.DB.prepare('INSERT INTO stripe_event (id, processed_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING').bind(event.id, Date.now());
  const subId = subscriptionIdOf(event);
  if (!subId) {
    await markEvent.run();
    return 'ignored';
  }
  // Which customer? The event object names it; if not, ask Stripe once.
  const obj = event.data.object as unknown as { customer?: unknown };
  let customerId = typeof obj.customer === 'string' ? obj.customer : ((obj.customer as { id?: string } | null)?.id ?? null);
  if (!customerId) {
    const first = await stripe.subscriptions.retrieve(subId);
    customerId = typeof first.customer === 'string' ? first.customer : first.customer.id;
  }
  // Compare-and-set on the row's version (updated_at): read the row, THEN read Stripe, then write only
  // if nobody changed the row in between; if someone did, read both again. So a handler that read
  // Stripe earlier can never overwrite one that read later, and the duplicate-subscription check below
  // always sees the row it writes against. Gives up (500, so Stripe retries) after a few conflicts.
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await drizzle(env.DB).select().from(billing).where(eq(billing.stripeCustomerId, customerId)).get();
    if (!row) throw new Error('billing: unknown Stripe customer');
    const sub = await stripe.subscriptions.retrieve(subId);
    const subCustomer = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
    if (subCustomer !== customerId) throw new Error('billing: subscription customer mismatch');
    const claimed = sub.metadata?.user_id;
    if (claimed && claimed !== row.userId) throw new Error('billing: subscription user mismatch');
    const storedLive = !!row.stripeSubscriptionId && !!row.status && LIVE.has(row.status);
    const same = row.stripeSubscriptionId === sub.id;
    if (!same && storedLive) {
      // A second Checkout (two tabs) made another subscription while one is live. Keep the first and
      // end the extra one, which is still in its free trial, so the person is never billed twice.
      if (LIVE.has(sub.status)) {
        await stripe.subscriptions.cancel(sub.id).catch((e: unknown) => {
          if ((e as { code?: string }).code !== 'resource_missing') throw e;
        });
      }
      await markEvent.run();
      return 'ignored';
    }
    const priceId = sub.items?.data?.[0]?.price?.id ?? null;
    const version = Math.max(Date.now(), row.updatedAt + 1);
    const update = env.DB.prepare(
      `UPDATE billing SET stripe_subscription_id = ?, status = ?, price_id = ?, trial_end = ?, current_period_end = ?, cancel_at_period_end = ?, updated_at = ? WHERE user_id = ? AND updated_at = ?`,
    ).bind(sub.id, sub.status, priceId, sub.trial_end ?? null, periodEndOf(sub), sub.cancel_at_period_end ? 1 : 0, version, row.userId, row.updatedAt);
    const result = await update.run();
    if ((result.meta.changes ?? 0) === 1) {
      await markEvent.run();
      return 'applied';
    }
  }
  throw new Error('billing: row kept changing, retry');
}

export function billingRoutes<E extends { Bindings: Env }>(
  app: Hono<E>,
  requireUser: (c: import('hono').Context<E>, opts?: { fresh?: boolean }) => Promise<BillingUser | null>,
) {
  const noStore = { 'Cache-Control': 'private, no-store' };

  app.get('/billing/status', async (c) => {
    // Fresh: this shows billing dates, so a revoked session must not read them from its cached cookie.
    const user = await requireUser(c, { fresh: true });
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (!billingEnabled(c.env)) {
      const off: BillingStatus = { enabled: false, entitled: false, status: null, plan: null, trialEnd: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, prices: { monthly: null, yearly: null } };
      return c.json(off, 200, noStore);
    }
    return c.json(await getStatus(c.env, user.id), 200, noStore);
  });

  app.post('/billing/checkout', async (c) => {
    if (!billingEnabled(c.env)) return c.json({ error: 'billing_off' }, 503, noStore);
    const user = await requireUser(c, { fresh: true });
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (!(await c.env.BILLING_LIMIT.limit({ key: user.id })).success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const body = (await c.req.json().catch(() => null)) as { plan?: unknown; userId?: unknown } | null;
    if (body?.plan !== 'monthly' && body?.plan !== 'yearly') return c.json({ error: 'invalid_plan' }, 400, noStore);
    // The page names the account it is showing; if the browser's session is another one by now, stop.
    if (typeof body.userId === 'string' && body.userId !== user.id) return c.json({ error: 'account_changed' }, 409, noStore);
    const result = await createCheckout(c.env, user, body.plan);
    if ('error' in result) return c.json({ error: result.error }, result.status, noStore);
    return c.json(result, 200, noStore);
  });

  app.post('/billing/portal', async (c) => {
    if (!billingEnabled(c.env)) return c.json({ error: 'billing_off' }, 503, noStore);
    const user = await requireUser(c, { fresh: true });
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (!(await c.env.BILLING_LIMIT.limit({ key: user.id })).success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const body = (await c.req.json().catch(() => null)) as { userId?: unknown } | null;
    if (typeof body?.userId === 'string' && body.userId !== user.id) return c.json({ error: 'account_changed' }, 409, noStore);
    const result = await createPortal(c.env, user.id);
    if ('error' in result) return c.json({ error: result.error }, result.status, noStore);
    return c.json(result, 200, noStore);
  });

  // Stripe calls this, not a browser: no cookies, signature instead (and so no Origin check, see index.ts).
  app.post('/billing/webhook', async (c) => {
    if (!billingEnabled(c.env)) return c.json({ error: 'billing_off' }, 503, noStore);
    const signature = c.req.header('stripe-signature');
    if (!signature) return c.json({ error: 'bad_signature' }, 400, noStore);
    const raw = await c.req.text();
    const stripe = stripeFor(c.env);
    let event: Stripe.Event;
    try {
      event = await stripe.webhooks.constructEventAsync(raw, signature, c.env.STRIPE_WEBHOOK_SECRET!, undefined, Stripe.createSubtleCryptoProvider());
    } catch {
      return c.json({ error: 'bad_signature' }, 400, noStore);
    }
    const seen = await c.env.DB.prepare('SELECT 1 AS x FROM stripe_event WHERE id = ?').bind(event.id).first();
    if (seen) return c.json({ received: true, duplicate: true }, 200, noStore);
    try {
      const outcome = await applyEvent(c.env, stripe, event);
      console.log(JSON.stringify({ event: 'stripe_webhook', type: event.type, outcome }));
    } catch (e) {
      // 500 makes Stripe retry later (e.g. the checkout.session.completed that beat our own save).
      console.error(JSON.stringify({ event: 'stripe_webhook_failed', type: event.type, error: String(e) }));
      return c.json({ error: 'retry' }, 500, noStore);
    }
    return c.json({ received: true }, 200, noStore);
  });
}
