import { forgetAnalyticsIdentity } from './analytics';
import { setKruMe } from './kru-hooks';
import { clearNotices } from './kru-notices';
import { resetSaved } from './kru-saved';
import { markLiffSignedOut } from './liff-auto-login';
import { clearPendingPromptPay } from './promptpay-pending';
import { unregisterPushToken } from './push';
import { REF_KEY, UTM_KEY } from './ref';

const INK_RECENT_KEY = 'bee.ink.recent';

/**
 * Centralizes client-side sign-out cleanup so manual sign-out, current-device revoke, and account
 * deletion all reset push registration, cached inbox/saved state, pending PromptPay/attribution/ink
 * device keys, analytics identity, LIFF auto-login, and the active learner uniformly.
 */
export function signOutKru(opts: { skipPush?: boolean } = {}): void {
  if (!opts.skipPush) void unregisterPushToken().catch(() => undefined);
  clearNotices();
  resetSaved();
  clearPendingPromptPay();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(UTM_KEY);
      localStorage.removeItem(REF_KEY);
      localStorage.removeItem(INK_RECENT_KEY);
    }
  } catch {
    // storage blocked
  }
  forgetAnalyticsIdentity();
  markLiffSignedOut();
  setKruMe(null);
}
