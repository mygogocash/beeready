import type { PassPlan } from '@beeready/shared';

/**
 * Payments follow the server (L, 2026-12-23): the worker's GET /api/billing/status says `enabled` only when
 * PAYMENTS_OPEN=yes AND the Stripe keys exist (src/billing.ts). While it is false, every plan button opens the
 * LINE OA with the plan typed in and the team activates the pass by hand; when it turns true, plan buttons go to
 * the checkout. So switching payment on is a worker setting only, with no app release.
 */

/** The message typed into the LINE chat when someone taps a plan. */
export function planInterestMessage(plan: PassPlan, price: number, username?: string | null): string {
  const name = plan === 'year' ? 'รายปี' : 'รายเดือน';
  return `สนใจแพ็กเกจ${name} ราคา ${price} บาท${username ? ` ชื่อผู้ใช้ ${username}` : ''} ค่ะ`;
}
