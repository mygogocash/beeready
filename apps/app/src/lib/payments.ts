import type { PassPlan } from '@beeready/shared';

/**
 * Payments are OFF (L, 2026-12-22): no card form, no QR, no slip. Every plan button opens the LINE OA
 * with the plan typed in, and the team activates the pass by hand. The worker has its own switch
 * (PAYMENTS_OPEN, default off), so a key added by mistake cannot turn this on. The checkout code stays
 * for later: set this to true and PAYMENTS_OPEN=yes together.
 */
export const PAYMENTS_OPEN = false;

/** The message typed into the LINE chat when someone taps a plan. */
export function planInterestMessage(plan: PassPlan, price: number, username?: string | null): string {
  const name = plan === 'year' ? 'รายปี' : 'รายเดือน';
  return `สนใจแพ็กเกจ${name} ราคา ${price} บาท${username ? ` ชื่อผู้ใช้ ${username}` : ''} ค่ะ`;
}
