import { forgetAnalyticsIdentity } from './analytics';
import { setKruMe } from './kru-hooks';
import { clearNotices } from './kru-notices';
import { resetSaved } from './kru-saved';
import { markLiffSignedOut } from './liff-auto-login';
import { unregisterPushToken } from './push';

/**
 * Centralizes client-side sign-out cleanup so manual sign-out, current-device revoke, and account
 * deletion all reset push registration, cached inbox/saved state, analytics identity, LIFF auto-login,
 * and the active learner uniformly.
 */
export function signOutKru(opts: { skipPush?: boolean } = {}): void {
  if (!opts.skipPush) void unregisterPushToken().catch(() => undefined);
  clearNotices();
  resetSaved();
  forgetAnalyticsIdentity();
  markLiffSignedOut();
  setKruMe(null);
}
