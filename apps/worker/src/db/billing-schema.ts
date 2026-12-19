import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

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
    /** Unix ms when a refunded/disputed pass was revoked, or null while valid. */
    revokedAt: integer('revoked_at'),
  },
  (t) => [
    index('pass_user_id_idx').on(t.userId),
    index('pass_plan_idx').on(t.plan),
    index('pass_payment_intent_idx').on(t.paymentIntentId),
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
  },
  (t) => [index('promo_claim_kind_idx').on(t.kind)],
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
    paidAt: integer('paid_at'),
    checkedAt: integer('checked_at'),
  },
  (t) => [uniqueIndex('pp_order_trans_ref_idx').on(t.transRef), index('pp_order_user_idx').on(t.userId), index('pp_order_status_idx').on(t.status)],
);

/**
 * Immutable replay-prevention table for verified PromptPay slips (promptpay.ts). Stores only the
 * SHA-256 hex digest of `trans_ref` (no user ID or personal data), so it survives account deletion.
 */
export const usedSlip = sqliteTable('used_slip', {
  transRefHash: text('trans_ref_hash').primaryKey(),
  createdAt: integer('created_at').notNull(),
});
