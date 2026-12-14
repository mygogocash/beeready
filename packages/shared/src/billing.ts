/** Plans sold through Stripe (apps/worker/src/billing.ts). */
export type BillingPlan = 'monthly' | 'yearly';

/** GET /api/billing/status */
export interface BillingStatus {
  /** False until the Worker has its Stripe secrets: the app hides the plan card. */
  enabled: boolean;
  /** True when the user has paid access now (trial, active, or retrying a failed renewal). */
  entitled: boolean;
  status: string | null;
  plan: BillingPlan | null;
  /** Unix seconds. */
  trialEnd: number | null;
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  /** Whole baht per period, read from the Stripe prices; null when unknown. */
  prices: { monthly: number | null; yearly: number | null };
}
