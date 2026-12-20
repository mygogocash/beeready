/**
 * Pure web/JS helpers for detecting LINE MINI App / LIFF launches and persisting the explicit
 * sign-out flag. Kept free of React Native / Expo imports so unit tests can run directly under `bun test`.
 */

export const LIFF_SIGNED_OUT_KEY = 'bee.liff.signedOut';

/** Pure detection helper (exported for unit tests). */
export function matchesLiffClient(input: {
  userAgent?: string;
  hash?: string;
  search?: string;
  storedInClient?: boolean;
}): boolean {
  const ua = input.userAgent ?? '';
  const hash = input.hash ?? '';
  const search = input.search ?? '';
  return (
    /Line\/\d+\.\d+\.\d+\s+LIFF/.test(ua) ||
    (/Line\/\d+\.\d+\.\d+/.test(ua) && /[#&](access_token|context_token|id_token)=/.test(hash)) ||
    /[?&]liff\.state=/.test(search) ||
    input.storedInClient === true
  );
}

/**
 * Heuristic check for whether the page was opened inside the LINE MINI App / LIFF browser.
 * Checking this before calling `liff.init()` prevents external requests and console noise on
 * regular desktop/mobile browsers and E2E tests.
 */
export function isLikelyLiffClient(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent ?? '' : '';
  const hash = window.location?.hash ?? '';
  const search = window.location?.search ?? '';
  let storedInClient = false;
  try {
    storedInClient = window.sessionStorage?.getItem('LIFF_STORE:isInClient') === '1';
  } catch {
    storedInClient = false;
  }
  return matchesLiffClient({ userAgent: ua, hash, search, storedInClient });
}

export function isLiffSignedOut(): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(LIFF_SIGNED_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

export function markLiffSignedOut(): void {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(LIFF_SIGNED_OUT_KEY, '1');
  } catch {
    // ignore storage errors in private browsing
  }
}

export function clearLiffSignedOut(): void {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(LIFF_SIGNED_OUT_KEY);
  } catch {
    // ignore storage errors
  }
}
