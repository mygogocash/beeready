/**
 * The ?ref= tag of the link or QR code the visitor came from (e.g. beeready.formulal.cc/?ref=poster1).
 * Kept in localStorage on first sight, so it survives navigation and the sign-up; sent with the
 * promo claim. Web only; elsewhere there is nothing to read.
 */
export const REF_KEY = 'beeready.ref';
const PATTERN = /^[a-z0-9_-]{1,40}$/;

export function captureRef(): void {
  if (typeof window === 'undefined' || !window.location?.search) return;
  try {
    const ref = new URLSearchParams(window.location.search).get('ref')?.trim().toLowerCase();
    // First tag wins: a later visit from a different link does not replace where they first came from.
    if (ref && PATTERN.test(ref) && !window.localStorage.getItem(REF_KEY)) window.localStorage.setItem(REF_KEY, ref);
  } catch {
    // storage blocked (private mode): the tag is simply not kept
  }
}

export function storedRef(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(REF_KEY);
  } catch {
    return null;
  }
}
