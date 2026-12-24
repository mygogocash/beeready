import { storedRef } from '@/lib/ref';

/**
 * Counts a step of the sign-up funnel, anonymously: the Worker adds 1 to a daily counter for
 * (step, ref tag). No cookie, no id and no address is stored, so it needs no consent. Web only, and
 * never throws or waits: a lost count is fine.
 */
export type FunnelStep =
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

const sentOnce = new Set<string>();

export function funnel(event: FunnelStep, opts: { once?: boolean } = {}): void {
  try {
    if (typeof window === 'undefined' || typeof window.fetch !== 'function' || !window.location?.origin) return;
    if (opts.once) {
      if (sentOnce.has(event)) return;
      sentOnce.add(event);
    }
    const ref = storedRef();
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
