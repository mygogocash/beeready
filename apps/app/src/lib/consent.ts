import { CONSENT_KEY, type ConsentChoice, type ConsentRecord, makeConsent, parseConsent } from '@beeready/shared';
import { useSyncExternalStore } from 'react';

/**
 * The learner's PDPA choice about non-essential analytics, kept on this device (localStorage,
 * `bee.consent.v1`).
 * - `undefined`: not read yet (static rendering and the hydration pass);
 * - `null`: no choice yet, so the banner shows and PostHog stays off;
 * - a record: "all" (ยอมรับทั้งหมด, PostHog on) or "essential" (เฉพาะที่จำเป็น, no PostHog at all).
 *
 * The static HTML always contains the banner; the pre-paint script in +html.tsx hides it when a
 * choice is stored (see headAnalyticsScript), so returning visitors never see it flash.
 */

let current: ConsentRecord | null | undefined;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** The stored choice (read once from localStorage on the client). */
export function getConsent(): ConsentRecord | null | undefined {
  if (current === undefined && typeof window !== 'undefined') {
    let raw: string | null = null;
    try {
      raw = storage()?.getItem(CONSENT_KEY) ?? null;
    } catch {
      // blocked storage: no choice yet
    }
    current = parseConsent(raw);
  }
  return current;
}

/** Saves the learner's choice on this device and tells the subscribers (analytics, the banner). */
export function setConsent(choice: ConsentChoice): void {
  current = makeConsent(choice, Date.now());
  try {
    storage()?.setItem(CONSENT_KEY, JSON.stringify(current));
  } catch {
    // storage full or blocked: the choice holds for this visit only
  }
  for (const l of listeners) l();
}

export function subscribeConsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The choice, re-rendering on change. `undefined` during static rendering and hydration. */
export function useConsent(): ConsentRecord | null | undefined {
  return useSyncExternalStore(subscribeConsent, getConsent, () => undefined);
}
