import { addDays, bangkokDay, daysBetween } from '../dates';

/**
 * The free trial (length set in the admin, built-in 30). It starts on the Bangkok day of sign-up and covers
 * that many calendar days, sign-up day included.
 *
 * What a paid plan looks like is not decided yet ("ดูแพ็กเกจ" is a placeholder), so `plan` is only
 * 'trial' or 'paid' for now.
 */
export const TRIAL_DAYS = 30;

export type PlanState = 'trial' | 'expired' | 'paid';

export interface TrialStatus {
  state: PlanState;
  /** Days left including today: the full length on sign-up day, 1 on the last day, 0 once expired. */
  daysLeft: number;
  totalDays: number;
  /** Bangkok day key of the last trial day ("หมดวันที่ …"). */
  lastDay: string;
  /** May the learner open lessons and practice sets? */
  hasAccess: boolean;
  /** Latest paid pass expiry (Unix ms), if any. */
  passUntil?: number | null;
  /** Source of the learner's current plan state. */
  planSource?: 'pass' | 'promo' | 'trial' | 'expired';
  /** Set while payment is open and the account picked a paid package but has not paid: it has no free period, and the app sends it to pay for this plan. */
  choosingPlan?: 'month' | 'year' | null;
}

export function trialStatus(signedUpAtMs: number, nowMs: number, paid = false, trialDays = TRIAL_DAYS): TrialStatus {
  const start = bangkokDay(signedUpAtMs);
  const lastDay = addDays(start, trialDays - 1);
  const daysLeft = Math.max(0, Math.min(trialDays, daysBetween(bangkokDay(nowMs), lastDay) + 1));
  const state: PlanState = paid ? 'paid' : daysLeft > 0 ? 'trial' : 'expired';
  return { state, daysLeft: paid ? 0 : daysLeft, totalDays: trialDays, lastDay, hasAccess: state !== 'expired' };
}

/** The header pill: "ทดลองฟรี เหลือ 5 วัน", "ทดลองฟรีหมดแล้ว", or nothing for paid plans. */
export function trialPillText(status: TrialStatus): string | null {
  if (status.state === 'paid' || status.choosingPlan) return null;
  if (status.state === 'expired') return 'ทดลองฟรีหมดแล้ว';
  return `ทดลองฟรี เหลือ ${status.daysLeft} วัน`;
}
