import {
  type BillingStatus,
  PASS_DAYS,
  type PaymentRow,
  type PassPlan,
  SITE_CONFIG,
} from '@beeready/shared';
import { Hono } from 'hono';
import type Stripe from 'stripe';

import type { Env } from './env';
import { readJsonLimited, readTextLimited } from './http';
import { activePricing, loadSettings } from './kru/settings';
import { hasUsername, promptpayEnabled } from './promptpay';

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
  return env.PAYMENTS_OPEN === 'yes' && !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);
}

const SESSION_COOKIE_RE = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/;

const defaultStripeMake = async (key: string): Promise<Stripe> => {
  const { default: StripeCtor } = await import('stripe');
  return new StripeCtor(key, { httpClient: StripeCtor.createFetchHttpClient(), maxNetworkRetries: 2 });
};

/** Overridable in tests (the Workers test runtime cannot reach api.stripe.com). */
export const stripeFactory: { make: (key: string) => Stripe | Promise<Stripe> } = {
  make: defaultStripeMake,
};

let cachedStripe: { key: string; client: Stripe } | null = null;

async function stripeFor(env: Env): Promise<Stripe> {
  const key = env.STRIPE_SECRET_KEY!;
  if (stripeFactory.make === defaultStripeMake) {
    if (cachedStripe && cachedStripe.key === key) return cachedStripe.client;
    const client = await defaultStripeMake(key);
    cachedStripe = { key, client };
    return client;
  }
  return stripeFactory.make(key);
}

const DAY_MS = 86_400_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Placeholder addresses Better Auth needs (guests, LINE without the email permission): not real. */
export const PLACEHOLDER_EMAIL = /@[a-z0-9.-]+\.beeready\.invalid$/i;
const RETURN_PATHS = ['/kru/plans', '/account'] as const;
export type CheckoutReturnPath = (typeof RETURN_PATHS)[number];

const WEBHOOK_MAX_BYTES = 256 * 1024;
const JSON_MAX_BYTES = 64 * 1024;

export interface BillingUser {
  id: string;
  email: string;
  name?: string | null;
  isAnonymous?: boolean | null;
}

/** When the user's latest non-revoked pass ends (Unix ms), or null if they never had one. */
export async function passUntil(env: Env, userId: string): Promise<number | null> {
  return (await env.DB.prepare('SELECT MAX(expires_at) AS e FROM pass WHERE user_id = ? AND revoked_at IS NULL').bind(userId).first<{ e: number | null }>())?.e ?? null;
}

export async function pricing(env: Env, userId: string | null): Promise<BillingStatus> {
  await loadSettings(env.DB);
  const pr = activePricing();
  return {
    enabled: billingEnabled(env),
    card: billingEnabled(env) && !!env.STRIPE_PUBLISHABLE_KEY,
    promptpay: promptpayEnabled(env),
    prices: {
      month: { list: pr.month, price: pr.month },
      year: { list: pr.yearList, price: pr.year },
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
  month: `${SITE_CONFIG.name} พาสรายเดือน (${PASS_DAYS.month} วัน)`,
  year: `${SITE_CONFIG.name} พาสรายปี (${PASS_DAYS.year} วัน)`,
};

export interface CheckoutOptions {
  returnTo?: CheckoutReturnPath;
  checkoutKey?: string;
}

function stripeObjectId(value: string | { id?: string } | null | undefined): string | null {
  if (typeof value === 'string' && value.length > 0) return value;
  if (value && typeof value === 'object' && typeof value.id === 'string' && value.id.length > 0) return value.id;
  return null;
}

export async function createCheckout(
  env: Env,
  user: BillingUser,
  plan: PassPlan,
  opts: CheckoutOptions = {},
): Promise<{ url: string; price: number } | { error: string; status: 400 | 502 }> {
  if (user.isAnonymous) return { error: 'account_required', status: 400 };
  await loadSettings(env.DB);
  const price = plan === 'year' ? activePricing().year : activePricing().month;
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const returnTo: CheckoutReturnPath = opts.returnTo === '/kru/plans' ? '/kru/plans' : '/account';
  // Validated client UUID lets double-clicks reuse one session without a 1-minute bucket replaying canceled sessions.
  const keySuffix = opts.checkoutKey && UUID_RE.test(opts.checkoutKey) ? opts.checkoutKey.toLowerCase() : crypto.randomUUID();
  const idempotencyKey = `beeready-pass-${user.id}-${plan}-${price}-${keySuffix}`;
  const metadata = { user_id: user.id, plan };
  const params: Stripe.Checkout.SessionCreateParams & { integration_identifier?: string } = {
    mode: 'payment',
    client_reference_id: user.id,
    ...(user.email && !PLACEHOLDER_EMAIL.test(user.email) ? { customer_email: user.email } : {}),
    line_items: [
      { quantity: 1, price_data: { currency: 'thb', unit_amount: price * 100, product_data: { name: NAMES[plan] } } },
    ],
    metadata,
    payment_intent_data: { metadata },
    success_url: `${origin}${returnTo}?checkout=success`,
    cancel_url: `${origin}${returnTo}?checkout=cancel`,
    integration_identifier: `beeready_web_${await lettersFor(idempotencyKey)}`,
  };
  let session: Stripe.Checkout.Session;
  try {
    session = await (await stripeFor(env)).checkout.sessions.create(params as Stripe.Checkout.SessionCreateParams, { idempotencyKey });
  } catch (e) {
    const err = e as { type?: unknown; code?: unknown; statusCode?: unknown } | null;
    console.error(
      JSON.stringify({
        event: 'stripe_checkout_failed',
        type: typeof err?.type === 'string' ? err.type : null,
        code: typeof err?.code === 'string' ? err.code : null,
        statusCode: typeof err?.statusCode === 'number' ? err.statusCode : null,
      }),
    );
    return { error: 'stripe_error', status: 502 };
  }
  if (!session.url) return { error: 'no_checkout_url', status: 502 };
  return { url: session.url, price };
}

const PLANS: readonly string[] = ['month', 'year'];

/**
 * A paid Checkout session becomes a pass: one ledger row (always) and one pass row (if the account
 * still exists). All in one batch; both inserts ignore a repeat of the same session.
 */
export async function grantPass(env: Env, session: Stripe.Checkout.Session, now = Date.now()): Promise<GrantOutcome> {
  if (session.mode !== 'payment' || session.payment_status !== 'paid') return 'ignored';
  const userId = session.client_reference_id ?? session.metadata?.user_id;
  const plan = session.metadata?.plan;
  if (!userId || !plan || !PLANS.includes(plan) || session.currency !== 'thb') return 'ignored';
  if ((session.amount_total ?? 0) <= 0) return 'ignored';
  const paymentIntentId = stripeObjectId(session.payment_intent);
  const method = await sessionPaidMethod(env, session.payment_intent);
  return grantPassRecord(env, {
    id: session.id,
    userId,
    plan: plan as PassPlan,
    amount: Math.round(session.amount_total! / 100),
    paymentIntentId,
    method,
  }, now);
}

export type GrantOutcome = 'granted' | 'ignored' | 'duplicate' | 'no_user';

/** Resolves the payment method type from a Stripe PaymentIntent's latest charge (never blocks or fails the grant). */
async function paidMethod(env: Env, pi: Stripe.PaymentIntent | { latest_charge?: string | { id?: string; payment_method_details?: { type?: string } } | null }): Promise<string | null> {
  const rawCharge = pi.latest_charge;
  if (rawCharge && typeof rawCharge === 'object' && typeof rawCharge.payment_method_details?.type === 'string') {
    return rawCharge.payment_method_details.type;
  }
  const charge = stripeObjectId(rawCharge as string | { id?: string } | null | undefined);
  if (!charge) return null;
  try {
    const c = await (await stripeFor(env)).charges.retrieve(charge);
    return typeof c.payment_method_details?.type === 'string' ? c.payment_method_details.type : null;
  } catch {
    return null;
  }
}

async function sessionPaidMethod(env: Env, paymentIntent: Stripe.Checkout.Session['payment_intent']): Promise<string | null> {
  if (!paymentIntent) return null;
  if (typeof paymentIntent === 'object' && 'latest_charge' in paymentIntent) {
    return paidMethod(env, paymentIntent as Stripe.PaymentIntent);
  }
  const piId = stripeObjectId(paymentIntent);
  if (!piId) return null;
  try {
    const pi = await (await stripeFor(env)).paymentIntents.retrieve(piId, { expand: ['latest_charge'] });
    return paidMethod(env, pi);
  } catch {
    return null;
  }
}

/** A paid in-app payment (Payment Element: card, Stripe PromptPay, etc.) becomes a pass; only intents made by createCardIntent count. */
export async function grantPassFromIntent(env: Env, pi: Stripe.PaymentIntent, now = Date.now()): Promise<GrantOutcome> {
  if (pi.status !== 'succeeded' || pi.metadata?.source !== 'element') return 'ignored';
  const userId = pi.metadata?.user_id;
  const plan = pi.metadata?.plan;
  if (!userId || !plan || !PLANS.includes(plan) || pi.currency !== 'thb' || (pi.amount_received ?? 0) <= 0) return 'ignored';
  return grantPassRecord(env, { id: pi.id, userId, plan: plan as PassPlan, amount: Math.round(pi.amount_received / 100), paymentIntentId: pi.id, method: await paidMethod(env, pi) }, now);
}

export interface PassGrant {
  /** Unique payment id (Checkout session, PaymentIntent or PromptPay order): a repeat grants nothing. */
  id: string;
  userId: string;
  plan: PassPlan;
  amount: number;
  paymentIntentId: string | null;
  /** Stripe payment method type, when known (e.g. 'card', 'promptpay'). */
  method?: string | null;
}

/**
 * Returns the two D1 statements (pass_sale + pass) that grant a pass atomically, computing
 * stacked `starts_at`/`expires_at` in SQL. Pass `requirePaidOrderId` when embedding inside a
 * `pp_order` approval batch so no sale/pass row is written unless that order transitioned to 'paid'.
 */
export function grantPassStatements(
  db: D1Database,
  g: PassGrant,
  now = Date.now(),
  opts?: { requirePaidOrderId?: string },
): [D1PreparedStatement, D1PreparedStatement] {
  const days = PASS_DAYS[g.plan];
  const notRevokedSql = g.paymentIntentId !== null
    ? ' AND NOT EXISTS (SELECT 1 FROM revoked_payment_intent WHERE payment_intent_id = ?'
    : '';
  if (opts?.requirePaidOrderId) {
    const saleSql =
      `INSERT INTO pass_sale (id, plan, amount_thb, created_at)
       SELECT ?1, ?2, ?3, ?4
       WHERE EXISTS (SELECT 1 FROM pp_order WHERE id = ?5 AND status = 'paid')` +
      (g.paymentIntentId !== null ? `${notRevokedSql}6)` : '') +
      `\n       ON CONFLICT (id) DO NOTHING`;
    const passSql =
      `INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, payment_intent_id, method)
       SELECT ?1, ?2, ?3, ?4, ?5,
         MAX(?5, COALESCE((SELECT MAX(expires_at) FROM pass WHERE user_id = ?2 AND revoked_at IS NULL), 0)),
         MAX(?5, COALESCE((SELECT MAX(expires_at) FROM pass WHERE user_id = ?2 AND revoked_at IS NULL), 0)) + ?6,
         ?7, ?8
       WHERE EXISTS (SELECT 1 FROM user WHERE id = ?2)
         AND EXISTS (SELECT 1 FROM pp_order WHERE id = ?9 AND status = 'paid')` +
      (g.paymentIntentId !== null ? `${notRevokedSql}7)` : '') +
      `\n       ON CONFLICT (id) DO NOTHING`;
    return [
      g.paymentIntentId !== null
        ? db.prepare(saleSql).bind(g.id, g.plan, g.amount, now, opts.requirePaidOrderId, g.paymentIntentId)
        : db.prepare(saleSql).bind(g.id, g.plan, g.amount, now, opts.requirePaidOrderId),
      db
        .prepare(passSql)
        .bind(g.id, g.userId, g.plan, g.amount, now, days * DAY_MS, g.paymentIntentId, g.method ?? null, opts.requirePaidOrderId),
    ];
  }
  const saleSql =
    g.paymentIntentId !== null
      ? `INSERT INTO pass_sale (id, plan, amount_thb, created_at)
         SELECT ?1, ?2, ?3, ?4
         WHERE NOT EXISTS (SELECT 1 FROM revoked_payment_intent WHERE payment_intent_id = ?5)
         ON CONFLICT (id) DO NOTHING`
      : `INSERT INTO pass_sale (id, plan, amount_thb, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`;
  const passSql =
    `INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at, payment_intent_id, method)
     SELECT ?1, ?2, ?3, ?4, ?5,
       MAX(?5, COALESCE((SELECT MAX(expires_at) FROM pass WHERE user_id = ?2 AND revoked_at IS NULL), 0)),
       MAX(?5, COALESCE((SELECT MAX(expires_at) FROM pass WHERE user_id = ?2 AND revoked_at IS NULL), 0)) + ?6,
       ?7, ?8
     WHERE EXISTS (SELECT 1 FROM user WHERE id = ?2)` +
    (g.paymentIntentId !== null ? `${notRevokedSql}7)` : '') +
    `\n     ON CONFLICT (id) DO NOTHING`;
  return [
    g.paymentIntentId !== null
      ? db.prepare(saleSql).bind(g.id, g.plan, g.amount, now, g.paymentIntentId)
      : db.prepare(saleSql).bind(g.id, g.plan, g.amount, now),
    db
      .prepare(passSql)
      .bind(g.id, g.userId, g.plan, g.amount, now, days * DAY_MS, g.paymentIntentId, g.method ?? null),
  ];
}

/**
 * One ledger row (always) and one pass row (if the account still exists), in one batch; both
 * inserts ignore a repeat of the same payment id. Passes stack on the user's last one.
 */
export async function grantPassRecord(env: Env, g: PassGrant, now = Date.now()): Promise<GrantOutcome> {
  const [sale, res] = await env.DB.batch(grantPassStatements(env.DB, g, now));
  if ((sale!.meta.changes ?? 0) === 0) return 'duplicate'; // a repeat of a payment already handled
  return (res!.meta.changes ?? 0) === 1 ? 'granted' : 'no_user';
}

const EMAIL_RE = /^[^\s@<>"(),:;]+@[^\s@<>"(),:;]+\.[^\s@<>"(),:;]{2,}$/;

/** The contact e-mail typed at checkout (receipt and refunds), or null. It is not verified: never sign in or match accounts with it. */
export async function savedPayEmail(env: Env, userId: string): Promise<string | null> {
  return (await env.DB.prepare('SELECT email FROM pay_email WHERE user_id = ?').bind(userId).first<{ email: string }>())?.email ?? null;
}

/** In-app Payment Element: enables Dashboard-configured payment methods (card, Stripe PromptPay, etc.); the webhook grants on payment_intent.succeeded. */
export async function createCardIntent(
  env: Env,
  user: BillingUser,
  plan: PassPlan,
  checkoutKey?: string,
  method?: 'card',
): Promise<{ clientSecret: string; publishableKey: string; price: number } | { error: string; status: 400 | 502 | 503 }> {
  if (user.isAnonymous) return { error: 'account_required', status: 400 };
  if (!env.STRIPE_PUBLISHABLE_KEY) return { error: 'card_off', status: 503 };
  await loadSettings(env.DB);
  const price = plan === 'year' ? activePricing().year : activePricing().month;
  const keySuffix = checkoutKey && UUID_RE.test(checkoutKey) ? checkoutKey.toLowerCase() : crypto.randomUUID();
  const receipt = user.email && !PLACEHOLDER_EMAIL.test(user.email) ? user.email : await savedPayEmail(env, user.id);
  const idempotencyKey = `beeready-intent-${user.id}-${plan}-${price}-${keySuffix}${method ? `-${method}` : ''}`;
  try {
    const pi = await (await stripeFor(env)).paymentIntents.create(
      {
        amount: price * 100,
        currency: 'thb',
        automatic_payment_methods: { enabled: true },
        // The checkout shows the PromptPay QR itself, so its card form must not offer PromptPay again.
        ...(method === 'card' ? { excluded_payment_method_types: ['promptpay' as const] } : {}),
        description: NAMES[plan],
        ...(receipt ? { receipt_email: receipt } : {}),
        metadata: { user_id: user.id, plan, source: 'element' },
      },
      { idempotencyKey },
    );
    if (!pi.client_secret) return { error: 'stripe_error', status: 502 };
    return { clientSecret: pi.client_secret, publishableKey: env.STRIPE_PUBLISHABLE_KEY, price };
  } catch (e) {
    const err = e as { type?: unknown; code?: unknown } | null;
    // The typed address passed our check but not Stripe's: the page asks for another one.
    if (err?.code === 'email_invalid') return { error: 'invalid_email', status: 400 };
    console.error(JSON.stringify({ event: 'stripe_intent_failed', type: typeof err?.type === 'string' ? err.type : null, code: typeof err?.code === 'string' ? err.code : null }));
    return { error: 'stripe_error', status: 502 };
  }
}

/** The number printed on the receipt: Buddhist year and the sale's running number. */
export function receiptNo(createdAt: number, seq: number | null): string {
  return `BR-${new Date(createdAt + 7 * 3_600_000).getUTCFullYear() + 543}-${String(seq ?? 0).padStart(6, '0')}`;
}

export async function paymentHistory(env: Env, userId: string): Promise<PaymentRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.plan, p.amount_thb, p.created_at, p.starts_at, p.expires_at, p.revoked_at, p.method, s.rowid AS seq
     FROM pass p LEFT JOIN pass_sale s ON s.id = p.id WHERE p.user_id = ? AND p.plan != 'grant' ORDER BY p.created_at DESC LIMIT 100`,
  )
    .bind(userId)
    .all<{ id: string; plan: PassPlan; amount_thb: number; created_at: number; starts_at: number; expires_at: number; revoked_at: number | null; method: string | null; seq: number | null }>();
  return results.map((r) => ({
    id: r.id,
    receiptNo: receiptNo(r.created_at, r.seq),
    plan: r.plan,
    amount: r.amount_thb,
    method: r.method === 'promptpay' || r.id.startsWith('pp_') ? 'promptpay' : 'card',
    paidAt: r.created_at,
    startsAt: r.starts_at,
    expiresAt: r.expires_at,
    refunded: r.revoked_at !== null,
  }));
}

export async function revokePassByPaymentIntent(env: Env, paymentIntentId: string, now = Date.now()): Promise<number> {
  const recordRevoked = env.DB.prepare(
    `INSERT INTO revoked_payment_intent (payment_intent_id, revoked_at)
     VALUES (?1, ?2)
     ON CONFLICT (payment_intent_id) DO NOTHING`,
  ).bind(paymentIntentId, now);
  const { results: targets } = await env.DB.prepare(
    `SELECT id, user_id, starts_at, expires_at FROM pass WHERE payment_intent_id = ? AND revoked_at IS NULL`,
  )
    .bind(paymentIntentId)
    .all<{ id: string; user_id: string; starts_at: number; expires_at: number }>();
  if (targets.length === 0) {
    await recordRevoked.run();
    return 0;
  }

  const userIds = Array.from(new Set(targets.map((t) => t.user_id)));
  const revokedIds = new Set(targets.map((t) => t.id));
  const userPassResults = await env.DB.batch(
    userIds.map((uid) =>
      env.DB.prepare(
        `SELECT id, starts_at, expires_at FROM pass WHERE user_id = ? AND revoked_at IS NULL ORDER BY starts_at ASC, created_at ASC, id ASC`,
      ).bind(uid),
    ),
  );

  const stmts: D1PreparedStatement[] = [
    recordRevoked,
    ...targets.map((t) =>
      env.DB.prepare(`UPDATE pass SET revoked_at = ?1 WHERE id = ?2 AND revoked_at IS NULL`).bind(now, t.id),
    ),
  ];
  const revokeStart = 1;
  const revokeEnd = revokeStart + targets.length;

  for (const res of userPassResults) {
    const rows = (res?.results ?? []) as { id: string; starts_at: number; expires_at: number }[];
    let prevOldEnd: number | null = null;
    let prevNewEnd: number | null = null;
    for (const p of rows) {
      if (revokedIds.has(p.id)) {
        if (prevOldEnd !== null && p.starts_at === prevOldEnd) {
          prevOldEnd = p.expires_at;
        } else {
          prevOldEnd = p.expires_at;
          prevNewEnd = p.starts_at;
        }
      } else if (prevOldEnd !== null && prevNewEnd !== null && p.starts_at === prevOldEnd) {
        const dur = Math.max(0, p.expires_at - p.starts_at);
        const newStart: number = prevNewEnd;
        const newEnd: number = newStart + dur;
        stmts.push(
          env.DB.prepare(
            `UPDATE pass SET starts_at = ?1, expires_at = ?2
             WHERE id = ?3 AND revoked_at IS NULL AND starts_at = ?4 AND expires_at = ?5`,
          ).bind(newStart, newEnd, p.id, p.starts_at, p.expires_at),
        );
        prevOldEnd = p.expires_at;
        prevNewEnd = newEnd;
      }
    }
  }

  const results = await env.DB.batch(stmts);
  let revoked = 0;
  for (let i = revokeStart; i < revokeEnd; i++) revoked += results[i]?.meta.changes ?? 0;
  return revoked;
}

export function billingRoutes<E extends { Bindings: Env }>(
  app: Hono<E>,
  requireUser: (c: import('hono').Context<E>, opts?: { fresh?: boolean }) => Promise<BillingUser | null>,
) {
  const noStore = { 'Cache-Control': 'private, no-store' };

  // Public prices and the live seat counters; the user's own pass end when signed in.
  app.get('/billing/status', async (c) => {
    const cookie = c.req.raw.headers.get('cookie');
    if (!cookie || !SESSION_COOKIE_RE.test(cookie)) {
      const cache = typeof caches !== 'undefined' && caches && 'default' in caches ? caches.default : null;
      const enabled = billingEnabled(c.env);
      const card = enabled && !!c.env.STRIPE_PUBLISHABLE_KEY;
      const pp = promptpayEnabled(c.env);
      const origin = new URL(c.env.BETTER_AUTH_URL).origin;
      const cacheKey = cache
        ? new Request(`${origin}/__edge/billing-status?en=${enabled ? 1 : 0}&ca=${card ? 1 : 0}&pp=${pp ? 1 : 0}`)
        : null;
      if (cache && cacheKey) {
        const hit = await cache.match(cacheKey);
        if (hit) {
          return new Response(hit.body, {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8', ...noStore },
          });
        }
      }
      const body = await pricing(c.env, null);
      const serialized = JSON.stringify(body);
      if (cache && cacheKey) {
        const putPromise = cache
          .put(
            cacheKey,
            new Response(serialized, {
              status: 200,
              headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' },
            }),
          )
          .catch(() => undefined);
        try {
          c.executionCtx.waitUntil(putPromise);
        } catch {
          // No ExecutionContext in standalone app.fetch() tests.
        }
      }
      return c.body(serialized, 200, { 'Content-Type': 'application/json; charset=utf-8', ...noStore });
    }
    const user = await requireUser(c);
    return c.json(await pricing(c.env, user && !user.isAnonymous ? user.id : null), 200, noStore);
  });

  app.post('/billing/checkout', async (c) => {
    if (!billingEnabled(c.env)) return c.json({ error: 'billing_off' }, 503, noStore);
    const user = await requireUser(c, { fresh: true });
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (!(await c.env.BILLING_LIMIT.limit({ key: user.id })).success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const parsed = await readJsonLimited<{ plan?: unknown; userId?: unknown; returnTo?: unknown; checkoutKey?: unknown }>(c.req.raw, JSON_MAX_BYTES);
    if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid_plan' }, parsed.tooLarge ? 413 : 400, noStore);
    const body = parsed.data;
    if (body?.plan !== 'month' && body?.plan !== 'year') return c.json({ error: 'invalid_plan' }, 400, noStore);
    // The page names the account it is showing; if the browser's session is another one by now, stop.
    if (typeof body.userId === 'string' && body.userId !== user.id) return c.json({ error: 'account_changed' }, 409, noStore);
    let returnTo: CheckoutReturnPath | undefined;
    if (body.returnTo !== undefined) {
      if (body.returnTo !== '/kru/plans' && body.returnTo !== '/account') return c.json({ error: 'invalid_return_to' }, 400, noStore);
      returnTo = body.returnTo;
    }
    let checkoutKey: string | undefined;
    if (body.checkoutKey !== undefined) {
      if (typeof body.checkoutKey !== 'string' || !UUID_RE.test(body.checkoutKey)) return c.json({ error: 'invalid_checkout_key' }, 400, noStore);
      checkoutKey = body.checkoutKey;
    }
    if (!user.isAnonymous && !(await hasUsername(c.env.DB, user.id))) return c.json({ error: 'username_required' }, 409, noStore);
    const result = await createCheckout(c.env, user, body.plan, { returnTo, checkoutKey });
    if ('error' in result) return c.json({ error: result.error }, result.status, noStore);
    return c.json(result, 200, noStore);
  });

  // The learner's own paid passes, newest first (profile history + receipts).
  app.get('/billing/history', async (c) => {
    const user = await requireUser(c, { fresh: true });
    if (!user || user.isAnonymous) return c.json({ error: 'unauthorized' }, 401, noStore);
    return c.json({ rows: await paymentHistory(c.env, user.id) }, 200, noStore);
  });

  // The contact e-mail of an account that has none, saved before the QR shows. Typing it again replaces it.
  app.put('/billing/email', async (c) => {
    const user = await requireUser(c, { fresh: true });
    if (!user || user.isAnonymous) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (!(await c.env.BILLING_LIMIT.limit({ key: `email:${user.id}` })).success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const parsed = await readJsonLimited<{ email?: unknown }>(c.req.raw, JSON_MAX_BYTES);
    const email = parsed.ok && typeof parsed.data?.email === 'string' ? parsed.data.email.trim() : '';
    if (email.length > 254 || !EMAIL_RE.test(email) || /\.invalid$/i.test(email)) return c.json({ error: 'invalid_email' }, 400, noStore);
    await c.env.DB.prepare(
      `INSERT INTO pay_email (user_id, email, updated_at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?1)
       ON CONFLICT (user_id) DO UPDATE SET email = excluded.email, updated_at = excluded.updated_at`,
    ).bind(user.id, email, Date.now()).run();
    return c.json({ ok: true }, 200, noStore);
  });

  app.post('/billing/intent', async (c) => {
    if (!billingEnabled(c.env)) return c.json({ error: 'billing_off' }, 503, noStore);
    const user = await requireUser(c, { fresh: true });
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (!(await c.env.BILLING_LIMIT.limit({ key: user.id })).success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const parsed = await readJsonLimited<{ plan?: unknown; userId?: unknown; checkoutKey?: unknown; method?: unknown }>(c.req.raw, JSON_MAX_BYTES);
    if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid_plan' }, parsed.tooLarge ? 413 : 400, noStore);
    const body = parsed.data;
    if (body?.plan !== 'month' && body?.plan !== 'year') return c.json({ error: 'invalid_plan' }, 400, noStore);
    if (typeof body.userId === 'string' && body.userId !== user.id) return c.json({ error: 'account_changed' }, 409, noStore);
    if (body.checkoutKey !== undefined && (typeof body.checkoutKey !== 'string' || !UUID_RE.test(body.checkoutKey))) return c.json({ error: 'invalid_checkout_key' }, 400, noStore);
    if (body.method !== undefined && body.method !== 'card') return c.json({ error: 'invalid_method' }, 400, noStore);
    if (!user.isAnonymous && !(await hasUsername(c.env.DB, user.id))) return c.json({ error: 'username_required' }, 409, noStore);
    const result = await createCardIntent(c.env, user, body.plan, body.checkoutKey as string | undefined, body.method);
    if ('error' in result) return c.json({ error: result.error }, result.status, noStore);
    return c.json(result, 200, noStore);
  });

  // Stripe calls this, not a browser: no cookies, signature instead (and so no Origin check, see index.ts).
  // Intentionally gated on Stripe credentials rather than PAYMENTS_OPEN so refunds, disputes, and async
  // payments still reconcile while new checkouts are paused.
  app.post('/billing/webhook', async (c) => {
    if (!(c.env.STRIPE_SECRET_KEY && c.env.STRIPE_WEBHOOK_SECRET)) return c.json({ error: 'billing_off' }, 503, noStore);
    const signature = c.req.header('stripe-signature');
    if (!signature) return c.json({ error: 'bad_signature' }, 400, noStore);
    const rawRead = await readTextLimited(c.req.raw, WEBHOOK_MAX_BYTES);
    if (!rawRead.ok) return c.json({ error: rawRead.tooLarge ? 'payload_too_large' : 'bad_signature' }, rawRead.tooLarge ? 413 : 400, noStore);
    let event: Stripe.Event;
    try {
      const [{ default: StripeCtor }, stripe] = await Promise.all([import('stripe'), stripeFor(c.env)]);
      event = await stripe.webhooks.constructEventAsync(rawRead.text, signature, c.env.STRIPE_WEBHOOK_SECRET!, undefined, StripeCtor.createSubtleCryptoProvider());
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
    } else if (event.type === 'payment_intent.succeeded') {
      try {
        const outcome = await grantPassFromIntent(c.env, event.data.object as Stripe.PaymentIntent);
        console.log(JSON.stringify({ event: 'stripe_webhook', type: event.type, outcome }));
        if (outcome === 'no_user') console.error(JSON.stringify({ event: 'pass_paid_for_missing_account', intent: (event.data.object as { id: string }).id }));
      } catch (e) {
        console.error(JSON.stringify({ event: 'stripe_webhook_failed', type: event.type, error: String(e) }));
        return c.json({ error: 'retry' }, 500, noStore);
      }
    } else if (event.type === 'charge.refunded') {
      const charge = event.data.object as { payment_intent?: string | { id?: string } | null; refunded?: boolean; amount_refunded?: number };
      const shouldRevoke = charge.refunded === true || (charge.amount_refunded ?? 0) > 0;
      const paymentIntentId = shouldRevoke ? stripeObjectId(charge.payment_intent) : null;
      if (paymentIntentId) {
        try {
          const revoked = await revokePassByPaymentIntent(c.env, paymentIntentId);
          console.log(JSON.stringify({ event: 'stripe_webhook', type: event.type, outcome: revoked > 0 ? 'revoked' : 'not_found', revoked }));
        } catch (e) {
          console.error(JSON.stringify({ event: 'stripe_webhook_failed', type: event.type, error: String(e) }));
          return c.json({ error: 'retry' }, 500, noStore);
        }
      } else {
        console.log(JSON.stringify({ event: 'stripe_webhook', type: event.type, outcome: 'ignored' }));
      }
    } else if (event.type === 'charge.dispute.created') {
      const dispute = event.data.object as { payment_intent?: string | { id?: string } | null };
      const paymentIntentId = stripeObjectId(dispute.payment_intent);
      if (paymentIntentId) {
        try {
          const revoked = await revokePassByPaymentIntent(c.env, paymentIntentId);
          console.log(JSON.stringify({ event: 'stripe_webhook', type: event.type, outcome: revoked > 0 ? 'revoked' : 'not_found', revoked }));
        } catch (e) {
          console.error(JSON.stringify({ event: 'stripe_webhook_failed', type: event.type, error: String(e) }));
          return c.json({ error: 'retry' }, 500, noStore);
        }
      } else {
        console.log(JSON.stringify({ event: 'stripe_webhook', type: event.type, outcome: 'ignored' }));
      }
    }
    return c.json({ received: true }, 200, noStore);
  });
}
