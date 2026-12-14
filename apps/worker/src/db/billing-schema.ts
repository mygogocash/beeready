import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * One row per paying (or once-paying) user: their Stripe customer and the latest synced state of
 * their subscription. Written only by the Stripe webhook (billing.ts), from a subscription that was
 * just retrieved from Stripe, never from an event payload.
 */
export const billing = sqliteTable(
  'billing',
  {
    userId: text('user_id').primaryKey(),
    stripeCustomerId: text('stripe_customer_id').notNull(),
    stripeSubscriptionId: text('stripe_subscription_id'),
    status: text('status'),
    priceId: text('price_id'),
    /** Unix seconds, as Stripe sends them. */
    trialEnd: integer('trial_end'),
    currentPeriodEnd: integer('current_period_end'),
    cancelAtPeriodEnd: integer('cancel_at_period_end').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('billing_stripe_customer_id_unique').on(t.stripeCustomerId)],
);

/** Stripe event IDs already applied, so a redelivered webhook is a no-op. */
export const stripeEvent = sqliteTable('stripe_event', {
  id: text('id').primaryKey(),
  processedAt: integer('processed_at').notNull(),
});
