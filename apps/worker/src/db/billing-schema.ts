import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { user } from './auth-schema';

/**
 * One row per paid pass (billing.ts). `id` is the Stripe Checkout session ID, so a redelivered
 * webhook cannot grant a pass twice. Passes stack: a new one starts when the user's last one ends.
 */
export const pass = sqliteTable(
  'pass',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    /** 'month' | 'year'. */
    plan: text('plan').notNull(),
    /** Whole baht actually charged. */
    amountThb: integer('amount_thb').notNull(),
    createdAt: integer('created_at').notNull(),
    startsAt: integer('starts_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    /** Stripe PaymentIntent ID when paid, used for refund/dispute lookups. */
    paymentIntentId: text('payment_intent_id'),
    /** Stripe payment method type that paid ('card', 'promptpay'); null on older rows. */
    method: text('method'),
    /** Unix ms when a refunded/disputed pass was revoked, or null while valid. */
    revokedAt: integer('revoked_at'),
    /** The transfer slip kept as a record (pass-slips.ts): its SLIP_R2 key and when it was sent. */
    slipKey: text('slip_key'),
    slipAt: integer('slip_at'),
  },
  (t) => [
    index('pass_payment_intent_idx').on(t.paymentIntentId),
    index('pass_user_revoked_expires_idx').on(t.userId, t.revokedAt, t.expiresAt),
    index('pass_slip_at_idx').on(t.slipAt).where(sql`${t.slipKey} IS NOT NULL`),
    index('pass_created_at_idx').on(t.createdAt),
    index('pass_live_expires_idx').on(t.revokedAt, t.expiresAt, t.userId, t.plan),
    index('pass_active_created_plan_idx').on(t.revokedAt, t.createdAt, t.plan, t.amountThb),
    index('pass_user_created_idx').on(t.userId, t.createdAt),
  ],
);

/** Anonymous sales ledger (no user ID): the seat counters read it, and it survives account deletion. */
export const passSale = sqliteTable('pass_sale', {
  id: text('id').primaryKey(),
  plan: text('plan').notNull(),
  amountThb: integer('amount_thb').notNull(),
  createdAt: integer('created_at').notNull(),
});

/**
 * Launch promo / no-card trial claims (promo.ts): one per user. kind 'promo' = free access for the
 * first N sign-ups, 'trial' = the 7-day trial after they are gone. `ref` is the QR / link source tag.
 */
export const promoClaim = sqliteTable(
  'promo_claim',
  {
    userId: text('user_id').primaryKey(),
    kind: text('kind').notNull(),
    ref: text('ref'),
    claimedAt: integer('claimed_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    /** The promo this claim came from (PromoRun.id); null = the launch promo. */
    promoId: text('promo_id'),
  },
  (t) => [
    index('promo_claim_promo_idx').on(t.promoId),
    index('promo_claim_kind_promo_idx').on(t.kind, t.promoId),
  ],
);

/** Direct PromptPay orders (promptpay.ts). `trans_ref` is the bank's slip reference: unique, so one slip pays once. */
export const ppOrder = sqliteTable(
  'pp_order',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    plan: text('plan').notNull(),
    amountThb: integer('amount_thb').notNull(),
    createdAt: integer('created_at').notNull(),
    qrExpiresAt: integer('qr_expires_at').notNull(),
    /** 'open' | 'paid' | 'review' | 'rejected'. */
    status: text('status').notNull().default('open'),
    reason: text('reason'),
    slipAmount: real('slip_amount'),
    transRef: text('trans_ref'),
    slipKey: text('slip_key'),
    /** SHA-256 hex digest of EasySlip transRef (persisted on rejected orders for replay prevention). */
    slipRefHash: text('slip_ref_hash'),
    paidAt: integer('paid_at'),
    checkedAt: integer('checked_at'),
    /** The team member who settled the order (admin-slips.ts); null = the slip check settled it. */
    decidedBy: text('decided_by'),
    decidedAt: integer('decided_at'),
    /** Underpaid: the learner's extra slip and its amount. */
    extraKey: text('extra_key'),
    extraThb: real('extra_thb'),
    /** Our refund slip (underpaid refund, or the excess of an overpaid order) and its amount. */
    refundKey: text('refund_key'),
    refundThb: real('refund_thb'),
  },
  (t) => [
    uniqueIndex('pp_order_trans_ref_idx').on(t.transRef),
    index('pp_order_user_idx').on(t.userId),
    index('pp_order_status_created_idx').on(t.status, t.createdAt),
    index('pp_order_created_status_idx')
      .on(t.createdAt, t.status, t.amountThb, t.decidedBy, t.reason)
      .where(sql`${t.status} != 'open'`),
    index('pp_order_user_created_idx')
      .on(t.userId, t.createdAt)
      .where(sql`${t.status} != 'open'`),
  ],
);

/**
 * Immutable replay-prevention table for verified PromptPay slips (promptpay.ts). Stores only the
 * SHA-256 hex digest of `trans_ref` (no user ID or personal data), so it survives account deletion.
 */
export const usedSlip = sqliteTable('used_slip', {
  transRefHash: text('trans_ref_hash').primaryKey(),
  createdAt: integer('created_at').notNull(),
});

/**
 * The plan an account picked on a package card before signing up (signup-plan.ts).
 */
export const signupPlan = sqliteTable('signup_plan', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  plan: text('plan').notNull(),
  createdAt: integer('created_at').notNull(),
  freeAt: integer('free_at'),
});

/**
 * The e-mail typed at checkout by an account that has none (billing.ts): for the receipt and refunds only.
 * Not verified, never used to sign in or to match accounts, so the same address may appear twice.
 */
export const payEmail = sqliteTable('pay_email', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/**
 * Revoked Stripe PaymentIntent IDs (billing.ts): blocks out-of-order checkout completion after a
 * refund/dispute event arrives before the pass row exists. No user ID or PII.
 */
export const revokedPaymentIntent = sqliteTable('revoked_payment_intent', {
  paymentIntentId: text('payment_intent_id').primaryKey(),
  revokedAt: integer('revoked_at').notNull(),
});
