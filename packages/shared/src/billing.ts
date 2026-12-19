import type { Question } from './content';

/**
 * Paid access is sold as one-time passes (no auto-renew): a month pass or a year pass, paid by card
 * or PromptPay through Stripe Checkout (apps/worker/src/billing.ts). Prices are in whole baht.
 */
export type PassPlan = 'month' | 'year';

/** Days of access one pass gives. */
export const PASS_DAYS: Record<PassPlan, number> = { month: 30, year: 365 };

/**
 * What a pass costs, in whole baht (L, 2026-12-18): month 45, year 245 shown as a cut from the 540
 * list price ("under 1 baht a day"). The admin studio (/settings) can change all three; these are
 * the built-in values that apply until it does.
 */
export interface Pricing {
  month: number;
  year: number;
  /** The crossed-out year price. */
  yearList: number;
}
export const DEFAULT_PRICING: Pricing = { month: 45, year: 245, yearList: 540 };
export const MAX_PRICE = 100_000;

/** True when the value is a valid Pricing (whole baht, 10 to MAX_PRICE, list at least the year price). */
export function isPricing(v: unknown): v is Pricing {
  const p = v as Partial<Pricing> | null;
  const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= 10 && (n as number) <= MAX_PRICE;
  return !!p && typeof p === 'object' && ok(p.month) && ok(p.year) && ok(p.yearList) && p.yearList! >= p.year!;
}

/**
 * Free-period numbers (admin /settings): launch-promo spots and days, and the no-card trial given
 * once the spots are gone. Built-in values apply until the admin saves them.
 */
export interface PromoSetting {
  spots: number;
  days: number;
  trialDays: number;
}
export const DEFAULT_PROMO: PromoSetting = { spots: 0, days: 60, trialDays: 30 };
export function isPromoSetting(v: unknown): v is PromoSetting {
  const p = v as Partial<PromoSetting> | null;
  const ok = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
  return !!p && typeof p === 'object' && ok(p.spots, 0, 1_000_000) && ok(p.days, 1, 3650) && ok(p.trialDays, 1, 3650);
}

/** Sign-in limit (admin /settings): how many devices may be signed in to one account at once. */
export interface SessionSetting {
  maxDevices: number;
}
export const DEFAULT_SESSIONS: SessionSetting = { maxDevices: 2 };
export function isSessionSetting(v: unknown): v is SessionSetting {
  const p = v as Partial<SessionSetting> | null;
  return !!p && typeof p === 'object' && !Array.isArray(p) && Number.isInteger(p.maxDevices) && p.maxDevices! >= 1 && p.maxDevices! <= 20;
}

/** Learning settings (admin /settings): daily practice target and per-subject pass thresholds. */
export interface LearningSetting {
  dailyPlanSize: number;
  subjectPassPct: Record<string, number>;
}
export const DEFAULT_LEARNING: LearningSetting = { dailyPlanSize: 10, subjectPassPct: {} };
const SUBJECT_ID_RE = /^[a-z0-9-]+$/;
export function isLearningSetting(v: unknown): v is LearningSetting {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const p = v as Partial<LearningSetting>;
  if (!Number.isInteger(p.dailyPlanSize) || p.dailyPlanSize! < 1 || p.dailyPlanSize! > 50) return false;
  const sp = p.subjectPassPct;
  if (!sp || typeof sp !== 'object' || Array.isArray(sp)) return false;
  const proto = Object.getPrototypeOf(sp);
  if (proto !== Object.prototype && proto !== null) return false;
  const entries = Object.entries(sp);
  if (entries.length > 50) return false;
  for (const [key, val] of entries) {
    if (!SUBJECT_ID_RE.test(key)) return false;
    if (!Number.isInteger(val) || val < 1 || val > 100) return false;
  }
  return true;
}

/** GET /api/billing/status */
export interface BillingStatus {
  /** False until the Worker has its Stripe secrets: the app hides the buy buttons. */
  enabled: boolean;
  prices: {
    month: { list: number; price: number };
    year: { list: number; price: number };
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
