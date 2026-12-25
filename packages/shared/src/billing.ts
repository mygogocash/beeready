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
 * One free promo (L, 2026-12-21: promos repeat): people who sign up between startsAt and endsAt
 * (Unix ms, end exclusive) get `days` free from sign-up, while `spots` are left. Periods never overlap.
 */
export interface PromoRun {
  id: string;
  name: string;
  startsAt: number;
  endsAt: number;
  spots: number;
  days: number;
}

/**
 * Free-period numbers (admin /settings). `promos`, once saved, replaces the single launch promo
 * (`spots`/`days`); `trialDays` is the no-card trial used when no promo runs or it is full.
 * Built-in values apply until the admin saves them.
 */
export interface PromoSetting {
  spots: number;
  days: number;
  trialDays: number;
  promos?: PromoRun[];
}
export const DEFAULT_PROMO: PromoSetting = { spots: 0, days: 60, trialDays: 30 };
const PROMO_ID_RE = /^[a-z0-9-]{4,40}$/;
export function isPromoRun(v: unknown): v is PromoRun {
  const p = v as Partial<PromoRun> | null;
  const ok = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
  return (
    !!p &&
    typeof p === 'object' &&
    typeof p.id === 'string' &&
    PROMO_ID_RE.test(p.id) &&
    typeof p.name === 'string' &&
    p.name.trim().length > 0 &&
    p.name.length <= 80 &&
    ok(p.startsAt, 0, 9e15) &&
    ok(p.endsAt, 0, 9e15) &&
    p.endsAt! > p.startsAt! &&
    ok(p.spots, 1, 1_000_000) &&
    ok(p.days, 1, 3650)
  );
}
/** Two promos overlap when one starts before the other ends. */
export function promosOverlap(list: PromoRun[]): boolean {
  const s = [...list].sort((a, b) => a.startsAt - b.startsAt);
  return s.some((p, i) => i > 0 && p.startsAt < s[i - 1]!.endsAt);
}
export function isPromoSetting(v: unknown): v is PromoSetting {
  const p = v as Partial<PromoSetting> | null;
  const ok = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
  if (!p || typeof p !== 'object' || !ok(p.spots, 0, 1_000_000) || !ok(p.days, 1, 3650) || !ok(p.trialDays, 1, 3650)) return false;
  if (p.promos === undefined) return true;
  return (
    Array.isArray(p.promos) &&
    p.promos.length <= 100 &&
    p.promos.every(isPromoRun) &&
    new Set(p.promos.map((x) => x.id)).size === p.promos.length &&
    !promosOverlap(p.promos)
  );
}
/** The promo running at `now`, if any. */
export function activePromo(s: Pick<PromoSetting, 'promos'>, now: number): PromoRun | null {
  return s.promos?.find((p) => p.startsAt <= now && now < p.endsAt) ?? null;
}

/**
 * How exam sets are put together (admin ข้อสอบ · ตั้งค่าการจัดชุด, L 2026-12-21). Saved now; the set
 * builder reads it once the question bank is big enough for backup sets.
 */
export interface SetRules {
  /** Full set: questions per subject (subject id -> count) and minutes. */
  perSubject: Record<string, number>;
  minutes: number;
  /** Minutes of each subject's own sitting (subject id -> minutes); they add up to `minutes`. */
  sittingMinutes?: Record<string, number>;
  /** Per-lesson split of a subject's questions: by bank size, or set by hand later. */
  perLesson: 'bank' | 'manual';
  /** Difficulty mix in %, easy · medium · hard (adds up to 100). */
  mix: [number, number, number];
  /** Backup sets kept ready per kind (full, each subject, each lesson). */
  backups: number;
  /** Fixed sets everyone takes first, then sets built per learner. */
  fixedSets: number;
  perLearner: boolean;
  /** At most this many questions from one original (similar questions) in a set. */
  maxPerOrigin: number;
  /** A question seen before may come back after this many days, once unseen ones run out. */
  repeatAfterDays: number;
  /** Share of a set tilted to the learner's weak subjects (0 = off). */
  weakTiltPct: number;
}
export const DEFAULT_SET_RULES: SetRules = {
  perSubject: { 'a-analysis': 50, 'a-english': 25, 'a-teacher': 25 },
  minutes: 300,
  sittingMinutes: { 'a-analysis': 150, 'a-english': 90, 'a-teacher': 60 },
  perLesson: 'bank',
  mix: [30, 50, 20],
  backups: 10,
  fixedSets: 5,
  perLearner: true,
  maxPerOrigin: 1,
  repeatAfterDays: 30,
  weakTiltPct: 20,
};
export function isSetRules(v: unknown): v is SetRules {
  const p = v as Partial<SetRules> | null;
  const int = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  const subjects = p.perSubject && typeof p.perSubject === 'object' && !Array.isArray(p.perSubject) ? Object.entries(p.perSubject) : null;
  return (
    !!subjects &&
    subjects.length > 0 &&
    subjects.length <= 10 &&
    subjects.every(([k, n]) => /^[a-z0-9-]{2,40}$/.test(k) && int(n, 0, 500)) &&
    int(p.minutes, 1, 600) &&
    (p.sittingMinutes === undefined ||
      (!!p.sittingMinutes &&
        typeof p.sittingMinutes === 'object' &&
        !Array.isArray(p.sittingMinutes) &&
        Object.entries(p.sittingMinutes).length <= 10 &&
        Object.entries(p.sittingMinutes).every(([k, n]) => /^[a-z0-9-]{2,40}$/.test(k) && int(n, 1, 600)))) &&
    (p.perLesson === 'bank' || p.perLesson === 'manual') &&
    Array.isArray(p.mix) &&
    p.mix.length === 3 &&
    p.mix.every((n) => int(n, 0, 100)) &&
    p.mix[0] + p.mix[1] + p.mix[2] === 100 &&
    int(p.backups, 1, 50) &&
    int(p.fixedSets, 0, 100) &&
    typeof p.perLearner === 'boolean' &&
    int(p.maxPerOrigin, 1, 10) &&
    int(p.repeatAfterDays, 1, 3650) &&
    int(p.weakTiltPct, 0, 50)
  );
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
  /** In-app card form (Stripe Payment Element) is ready: publishable key + secrets exist. */
  card?: boolean;
  /** Direct PromptPay QR + slip check is ready (company PromptPay ID set). */
  promptpay?: boolean;
}

/** In-app card payment: the Payment Element confirms this PaymentIntent. */
export interface CardIntentResponse {
  clientSecret: string;
  publishableKey: string;
  price: number;
}

/**
 * Direct PromptPay order (QR to the company account + slip check).
 * open: waiting for a slip; paid: slip checked, pass granted; review: the team checks it by hand;
 * rejected: the slip did not match (see reason), a new slip can be sent.
 */
export type PromptPayStatus = 'open' | 'paid' | 'review' | 'rejected';
/**
 * Why a slip did not pass. The slip check sets amount / receiver / too_old / duplicate / unreadable;
 * the team sets not_slip (not a slip picture) or incomplete (the transfer did not go through), and
 * refunded closes an underpaid order the team paid back (L, 2026-12-21).
 */
export type SlipReason = 'amount' | 'receiver' | 'too_old' | 'duplicate' | 'unreadable' | 'not_slip' | 'incomplete' | 'refunded';

export interface PromptPayOrder {
  id: string;
  plan: PassPlan;
  amount: number;
  /** QR stops being shown after this (Unix ms); a slip can still be sent later. */
  qrExpiresAt: number;
  status: PromptPayStatus;
  reason?: SlipReason | null;
  /** Amount read from the last slip, when it did not match. */
  slipAmount?: number | null;
  /** When the slip was paid (Unix ms), from the slip. */
  paidAt?: number | null;
  /** Pass end after a paid order. */
  passUntil?: number | null;
  /** QR image (SVG markup), only on create. */
  qrSvg?: string;
}

/** Most a slip image may weigh. */
export const SLIP_MAX_BYTES = 2 * 1024 * 1024;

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
  /** The visitor's random id (kept in this browser): the daily ranking counts one play per id. */
  player?: string;
  /** Time taken on the set, ms. Kept for old pages: the ranking time is the Worker's own (token). */
  durationMs?: number;
  /** From POST /api/free-round/start when the set began: without it the play is not ranked. */
  token?: string;
  /** The prescreen answers (each one may be skipped). */
  profile?: FreePlayerProfile;
}
export interface FreeRoundGradeResponse {
  results: { questionId: string; correct: boolean; answerIndex?: number }[];
  /** The daily ranking after this play (when a player id was sent). */
  rank?: FreeRankResponse;
}

/** Prescreen (approved B, L 2026-12-19): one tap per screen, every question skippable. */
export const FREE_EDUCATION = ['กำลังเรียน ป.ตรี', 'จบ ป.ตรี', 'ป.โท ขึ้นไป'] as const;
export const FREE_MAJORS = ['ปฐมวัย', 'ประถม', 'ภาษาไทย', 'คณิต', 'วิทย์', 'อังกฤษ', 'สังคม', 'อื่น ๆ'] as const;
export const FREE_ATTEMPTS = ['ครั้งแรก', 'ครั้งที่ 2', '3 ครั้งขึ้นไป'] as const;
export interface FreePlayerProfile {
  nickname?: string;
  education?: (typeof FREE_EDUCATION)[number];
  major?: (typeof FREE_MAJORS)[number];
  attempt?: (typeof FREE_ATTEMPTS)[number];
}
/** Longest nickname shown in the ranking. */
export const FREE_NICKNAME_MAX = 20;
/** The ranking opens once this many people played the day's set (default; the admin may change it). */
export const FREE_RANK_MIN_PLAYERS = 1;

export interface FreeRankRow {
  rank: number;
  nickname: string;
  score: number;
  /** Time taken, ms. */
  ms: number;
  me?: boolean;
}

/** GET /api/free-round/rank: today's ranking for one player (by id). Resets with each new set. */
export interface FreeRankResponse {
  round: number;
  /** People who played the set. */
  total: number;
  minPlayers: number;
  /** False until total reaches minPlayers (1 by default, so the board opens with the first player). */
  open: boolean;
  /** This player's play, when they played this set. */
  me: (FreeRankRow & { beatPct: number; questions: number; answers: (number | null)[] }) | null;
  /** How many places one more right answer would have gained (0 when already first). */
  gainForOneMore: number;
  /** Top 7 (open ranking only). */
  top: FreeRankRow[];
}

/** GET /api/free-round/rank/all: the whole ranking, a page at a time, optionally one major. */
export interface FreeRankAllResponse {
  round: number;
  total: number;
  rows: FreeRankRow[];
  me: FreeRankRow | null;
  nextOffset: number | null;
}

/** One paid pass on the profile's payment history and its receipt. */
export interface PaymentRow {
  id: string;
  /** Receipt number, e.g. BR-2569-000123 (Buddhist year of payment + ledger sequence). */
  receiptNo: string;
  plan: PassPlan;
  amount: number;
  method: 'promptpay' | 'card';
  paidAt: number;
  startsAt: number;
  expiresAt: number;
  refunded: boolean;
}

/**
 * The short order reference a learner reads out or screenshots (last 8 characters of the order id,
 * upper case). The admin shows and searches the same value, so a screenshot is enough to find the order.
 */
export function orderRef(orderId: string): string {
  const t = orderId.trim();
  return t ? t.slice(-8).toUpperCase() : '-';
}
