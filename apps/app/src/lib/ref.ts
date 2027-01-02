import { getConsent, subscribeConsent } from './consent';

/**
 * The ?ref= tag of the link or QR code the visitor came from (e.g. beeready.ing/?ref=poster1, or the
 * short links /ig, /fb and /yt), and the UTM tags of the same visit.
 *
 * - For everyone: held in memory only, for the anonymous step counts (lib/funnel.ts). Between two
 *   full page loads it is read again from the page the visitor just came from, so nothing is stored.
 * - Only with "วิเคราะห์การใช้งาน" on (ยอมรับทั้งหมด): also kept in localStorage, so it is still known
 *   at the sign-up, which then saves it with the account. Without it, a kept tag is removed.
 *
 * Web only; elsewhere there is nothing to read. The landing page does the same in its own script
 * (public/landing-classic.html).
 */
export const REF_KEY = 'beeready.ref';
export const UTM_KEY = 'beeready.utm';
const PATTERN = /^[a-z0-9_-]{1,40}$/;
const SHORT_LINK = /^\/(ig|fb|yt)\/?$/i;
const UTM = ['utm_source', 'utm_medium', 'utm_campaign'] as const;

type Tags = { ref?: string; utm?: Record<string, string> };
let visit: Tags = {};
let watching = false;

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function' ? window.localStorage : null;
  } catch {
    return null;
  }
}

const mayKeep = () => getConsent()?.choice === 'all';

function tagsOf(url: URL): Tags {
  const clean = (v: string | null | undefined) => {
    const t = v?.trim().toLowerCase();
    return t && PATTERN.test(t) ? t : undefined;
  };
  const utm: Record<string, string> = {};
  for (const k of UTM) {
    const v = clean(url.searchParams.get(k));
    if (v) utm[k] = v;
  }
  return { ref: clean(SHORT_LINK.exec(url.pathname)?.[1] ?? url.searchParams.get('ref')), utm: Object.keys(utm).length > 0 ? utm : undefined };
}

/** Keeps the tags of this visit on the device, or removes them, as the learner chose. */
function settle() {
  const ls = storage();
  if (!ls) return;
  try {
    if (!mayKeep()) {
      ls.removeItem(REF_KEY);
      ls.removeItem(UTM_KEY);
      return;
    }
    // First tag wins: a later visit from a different link does not replace where they first came from.
    if (visit.ref && !ls.getItem(REF_KEY)) ls.setItem(REF_KEY, visit.ref);
    if (visit.utm && !ls.getItem(UTM_KEY)) ls.setItem(UTM_KEY, JSON.stringify(visit.utm));
  } catch {
    // storage blocked (private mode): the tag is simply not kept
  }
}

export function captureRef(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !window.location?.href) return;
  try {
    const here = new URL(window.location.href);
    const own = tagsOf(here);
    const from = document.referrer ? new URL(document.referrer) : null;
    const before = from?.host === here.host ? tagsOf(from) : {};
    visit = { ref: visit.ref ?? own.ref ?? before.ref, utm: visit.utm ?? own.utm ?? before.utm };
    // The sign-up pages then show a clean address (withRef adds the tag when changing browser).
    if (own.ref && /^\/(login|register)\/?$/.test(here.pathname)) {
      here.searchParams.delete('ref');
      window.history.replaceState(window.history.state, '', here.pathname + here.search + here.hash);
    }
    settle();
    if (!watching) {
      watching = true;
      subscribeConsent(settle);
    }
  } catch {
    // never block the page for a tag
  }
}

/** The tag to send with an account: only when the learner allowed it. */
export function storedRef(): string | null {
  try {
    return mayKeep() ? (storage()?.getItem(REF_KEY) ?? visit.ref ?? null) : null;
  } catch {
    return visit.ref ?? null;
  }
}

/** The tag for the anonymous counts: known for everyone during the visit itself. */
export function visitRef(): string | null {
  return storedRef() ?? visit.ref ?? null;
}

/**
 * The same address with the tag in it. Used where the page may go on in another browser (from inside
 * Facebook, Instagram or LINE to Safari or Chrome), which knows nothing about this visit.
 */
export function withRef(href: string): string {
  const ref = visitRef();
  if (!ref || !href || /[?&]ref=/.test(href)) return href;
  const [page, hash] = href.split('#', 2);
  return `${page}${page!.includes('?') ? '&' : '?'}ref=${encodeURIComponent(ref)}${hash ? `#${hash}` : ''}`;
}

/** The tags for the server to save once with a new account: only when the learner allowed it. */
export function storedSource(): { ref?: string; utmSource?: string; utmMedium?: string; utmCampaign?: string } | null {
  if (!mayKeep()) return null;
  let utm = visit.utm ?? {};
  try {
    const raw = storage()?.getItem(UTM_KEY);
    if (raw) utm = JSON.parse(raw) as Record<string, string>;
  } catch {
    // blocked or broken: the tags of this visit
  }
  const out = { ref: storedRef() ?? undefined, utmSource: utm.utm_source, utmMedium: utm.utm_medium, utmCampaign: utm.utm_campaign };
  return out.ref || out.utmSource || out.utmMedium || out.utmCampaign ? out : null;
}
