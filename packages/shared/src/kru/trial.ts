import { addDays, bangkokDay, daysBetween } from '../dates';

/**
 * The free trial: "สมัครเพื่อทดลองใช้ฟรี 7 วัน". It starts on the Bangkok day of sign-up and covers
 * TRIAL_DAYS calendar days, sign-up day included, so it ends at midnight before day 8.
 *
 * What a paid plan looks like is not decided yet ("ดูแพ็กเกจ" is a placeholder), so `plan` is only
 * 'trial' or 'paid' for now.
 */
export const TRIAL_DAYS = 7;

export type PlanState = 'trial' | 'expired' | 'paid';

export interface TrialStatus {
  state: PlanState;
  /** Days left including today: 7 on sign-up day, 1 on the last day, 0 once expired. */
  daysLeft: number;
  totalDays: number;
  /** Bangkok day key of the last trial day ("หมดวันที่ …"). */
  lastDay: string;
  /** May the learner open lessons and practice sets? */
  hasAccess: boolean;
}

export function trialStatus(signedUpAtMs: number, nowMs: number, paid = false): TrialStatus {
  const start = bangkokDay(signedUpAtMs);
  const lastDay = addDays(start, TRIAL_DAYS - 1);
  const daysLeft = Math.max(0, Math.min(TRIAL_DAYS, daysBetween(bangkokDay(nowMs), lastDay) + 1));
  const state: PlanState = paid ? 'paid' : daysLeft > 0 ? 'trial' : 'expired';
  return { state, daysLeft: paid ? 0 : daysLeft, totalDays: TRIAL_DAYS, lastDay, hasAccess: state !== 'expired' };
}

/** The header pill: "ทดลองฟรี เหลือ 5 วัน", "ทดลองฟรีหมดแล้ว", or nothing for paid plans. */
export function trialPillText(status: TrialStatus): string | null {
  if (status.state === 'paid') return null;
  if (status.state === 'expired') return 'ทดลองฟรีหมดแล้ว';
  return `ทดลองฟรี เหลือ ${status.daysLeft} วัน`;
}
