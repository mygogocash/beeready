import type { PassPlan } from '@beeready/shared';
import { router } from 'expo-router';

import { api } from './api';
import { checkoutHref } from './plan-intent';
import { refreshKruMe } from './kru-hooks';

/**
 * Tell the server which paid package this new account picked, then go and pay for it (L, 2026-12-23: monthly >
 * register > pay monthly; yearly > register > pay yearly). While payment is off, or for an account that already
 * existed, the server ignores it and the normal free trial stands. A failed call never blocks the way to the checkout.
 */
export async function payForPick(plan: PassPlan): Promise<void> {
  try {
    await api.signupPlan(plan);
    await refreshKruMe();
  } catch {
    // Offline or refused: the checkout still opens.
  }
  router.replace(checkoutHref(plan));
}

/** The free-trial choice for someone who picked a paid package and then did not pay. */
export async function chooseFreeTrial(): Promise<void> {
  await api.signupPlan('free');
  await refreshKruMe();
}
