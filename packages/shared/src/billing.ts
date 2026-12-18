import type { Question } from './content';

/**
 * Paid access is sold as one-time passes (no auto-renew): a month pass or a year pass, paid by card
 * or PromptPay through Stripe Checkout (apps/worker/src/billing.ts). Prices are in whole baht.
 */
export type PassPlan = 'month' | 'year';

/** Days of access one pass gives. */
export const PASS_DAYS: Record<PassPlan, number> = { month: 30, year: 365 };

/** The price list (crossed-out) price of each pass. */
export const LIST_PRICE: Record<PassPlan, number> = { month: 45, year: 540 };

/** Month pass price (L, 2026-12-18): 45 baht, no crossed-out price. */
export const MONTH_LAUNCH_PRICE = 45;

/**
 * Year pass tiers (L, 2026-12-18): one price, 245 baht, shown as a cut from the 540 list price
 * ("under 1 baht a day"). `size` of null = no limit; the tier shape stays so a launch tier can return.
 */
export const YEAR_TIERS: readonly { price: number; size: number | null }[] = [
  { price: 245, size: null },
];

export interface PriceTier {
  price: number;
  /** Seats in the tier, and how many are left; null = unlimited. */
  size: number | null;
  left: number | null;
}

/** The price a pass costs now, given how many year passes are already sold. Pure: the server and the app agree. */
export function yearTiers(yearSold: number): PriceTier[] {
  let before = 0;
  return YEAR_TIERS.map((t) => {
    const sold = Math.min(Math.max(yearSold - before, 0), t.size ?? Infinity);
    before += t.size ?? 0;
    return { price: t.price, size: t.size, left: t.size === null ? null : t.size - sold };
  });
}

export function currentYearPrice(yearSold: number): number {
  return (yearTiers(yearSold).find((t) => t.left === null || t.left > 0) ?? yearTiers(yearSold).at(-1)!).price;
}

/** GET /api/billing/status */
export interface BillingStatus {
  /** False until the Worker has its Stripe secrets: the app hides the buy buttons. */
  enabled: boolean;
  prices: {
    month: { list: number; price: number };
    year: { list: number; price: number; tiers: PriceTier[] };
  };
  /** Latest pass expiry (Unix ms), or null if the user never bought one. */
  passUntil: number | null;
}

export type PromoKind = 'promo' | 'trial';

/** GET /api/promo: the free-period counter, and this user's own free period when signed in. */
export interface PromoResponse {
  /** Free spots in the launch promo, and how many are left. */
  spots: number;
  left: number;
  /** Days of free access a promo spot gives (from sign-up), and the no-card trial length once the spots are gone. */
  days: number;
  trialDays: number;
  /** This user's free period, if signed in with an account. Times are Unix milliseconds. */
  mine: { kind: PromoKind; expiresAt: number; active: boolean } | null;
}

/** Why a learner has (or lacks) full access. 'open' = the paywall is off. */
export type AccessSource = 'open' | 'pass' | 'promo' | 'trial' | 'free';

/** GET /api/access */
export interface AccessResponse {
  entitled: boolean;
  source: AccessSource;
  /** When the current full access ends (Unix ms), if it has an end. */
  until: number | null;
  /** Without full access: questions allowed per day, and how many were used today (Bangkok time). */
  dailyLimit: number;
  usedToday: number;
  /** Full mock exams and the analysis need full access. */
  mocksLocked: boolean;
  analysisLocked: boolean;
}

/** Free questions a day without full access. */
export const FREE_DAILY_QUESTIONS = 10;

/** A question of the free round, as the browser may see it (no answer). */
export type FreeRoundQuestion = Question;

export interface FreeRound {
  round: number;
  /** Unix ms. */
  startsAt: number;
  endsAt: number;
  questions: FreeRoundQuestion[];
}

/** GET /api/free-round: the open round, its countdown, and the previous round. */
export interface FreeRoundResponse {
  current: FreeRound;
  previous: FreeRound | null;
  now: number;
}

/** POST /api/free-round/grade: the whole set at once; the reasons (เฉลย) are for signed-up learners. */
export interface FreeRoundGradeRequest {
  round: number;
  /** One choice index per question, in order; null = skipped. */
  answers: (number | null)[];
}
export interface FreeRoundGradeResponse {
  results: { questionId: string; correct: boolean; answerIndex: number }[];
}
