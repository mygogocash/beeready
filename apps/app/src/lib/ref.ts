/**
 * The ?ref= tag of the link or QR code the visitor came from (e.g. beeready.ing/?ref=poster1).
 * Kept in localStorage on first sight, so it survives navigation and the sign-up; sent with the
 * promo claim. Web only; elsewhere there is nothing to read.
 */
export const REF_KEY = 'beeready.ref';
export const UTM_KEY = 'beeready.utm';
const PATTERN = /^[a-z0-9_-]{1,40}$/;

export function captureRef(): void {
  if (typeof window === 'undefined' || !window.location?.search) return;
  try {
    const ls = typeof window.localStorage?.getItem === 'function' && typeof window.localStorage?.setItem === 'function' ? window.localStorage : null;
    if (!ls) return;
    const ref = new URLSearchParams(window.location.search).get('ref')?.trim().toLowerCase();
    // First tag wins: a later visit from a different link does not replace where they first came from.
    if (ref && PATTERN.test(ref) && !ls.getItem(REF_KEY)) ls.setItem(REF_KEY, ref);
    // UTM tags of the same visit (first visit wins, like the ref).
    if (!ls.getItem(UTM_KEY)) {
      const q = new URLSearchParams(window.location.search);
      const utm: Record<string, string> = {};
      for (const k of ['utm_source', 'utm_medium', 'utm_campaign'] as const) {
        const v = q.get(k)?.trim().toLowerCase();
        if (v && PATTERN.test(v)) utm[k] = v;
      }
      if (Object.keys(utm).length > 0) ls.setItem(UTM_KEY, JSON.stringify(utm));
    }
  } catch {
    // storage blocked (private mode): the tag is simply not kept
  }
}

export function storedRef(): string | null {
  try {
    if (typeof window === 'undefined' || typeof window.localStorage?.getItem !== 'function') return null;
    return window.localStorage.getItem(REF_KEY);
  } catch {
    return null;
  }
}

/** The ref and UTM tags kept from the visit that brought the learner, for the server to save once. */
export function storedSource(): { ref?: string; utmSource?: string; utmMedium?: string; utmCampaign?: string } | null {
  try {
    if (typeof window === 'undefined' || typeof window.localStorage?.getItem !== 'function') return null;
    const ref = window.localStorage.getItem(REF_KEY) ?? undefined;
    const raw = window.localStorage.getItem(UTM_KEY);
    const utm = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const out = { ref, utmSource: utm.utm_source, utmMedium: utm.utm_medium, utmCampaign: utm.utm_campaign };
    return out.ref || out.utmSource || out.utmMedium || out.utmCampaign ? out : null;
  } catch {
    return null;
  }
}
