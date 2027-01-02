import { visitRef } from './ref';

/**
 * Counts a step of the sign-up funnel, anonymously: the Worker adds 1 to a daily counter for
 * (step, ref tag). No cookie, no id and no address is stored, so it needs no consent. Web only, and
 * never throws or waits: a lost count is fine.
 */
export type FunnelStep =
  | 'visit'
  | 'landing_cta'
  | 'register_start'
  | 'register_done'
  | 'lesson_start'
  | 'quiz_done'
  | 'set_start'
  | 'set_submit'
  | 'plans_view'
  | 'plan_click'
  | 'line_click'
  | 'free_start'
  | 'free_done'
  | 'free_to_register';

/** The pages a shared link opens. The landing page counts its own visits (public/landing-classic.html). */
const ENTRY_PAGE = /^\/(free|register)\/?$/;

/**
 * Counts a visit: the site was opened at /free or /register from outside. Coming from another
 * BeeReady page, a reload and the back button are not new visits. Nothing is stored to know this.
 */
export function countVisit(): void {
  try {
    if (typeof window === 'undefined' || !ENTRY_PAGE.test(window.location?.pathname ?? '')) return;
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (nav && nav.type !== 'navigate') return;
    if (document.referrer && new URL(document.referrer).host === window.location.host) return;
    const send = () => funnel('visit', { once: true });
    // A page the browser loads ahead of time counts only when it is really opened.
    if ((document as Document & { prerendering?: boolean }).prerendering) document.addEventListener('prerenderingchange', send, { once: true });
    else send();
  } catch {
    // never block the page for a statistic
  }
}

const sentOnce = new Set<string>();

export function funnel(event: FunnelStep, opts: { once?: boolean } = {}): void {
  try {
    if (typeof window === 'undefined' || typeof window.fetch !== 'function' || !window.location?.origin) return;
    if (opts.once) {
      if (sentOnce.has(event)) return;
      sentOnce.add(event);
    }
    const ref = visitRef();
    void window
      .fetch('/api/funnel', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(ref ? { event, ref } : { event }),
        keepalive: true,
      })
      .catch(() => {});
  } catch {
    // never block the page for a statistic
  }
}
