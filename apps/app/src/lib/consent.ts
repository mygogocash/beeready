import { CONSENT_KEY, type ConsentChoice, type ConsentRecord, makeConsent, parseConsent } from '@beeready/shared';
import { useSyncExternalStore } from 'react';

/**
 * The learner's PDPA choice about non-essential analytics, kept on this device (localStorage,
 * `bee.consent.v1`).
 * - `undefined`: not read yet (static rendering and the hydration pass);
 * - `null`: no choice yet, so the banner shows and PostHog stays off;
 * - a record: "all" (ยอมรับทั้งหมด, PostHog on) or "essential" (เฉพาะที่จำเป็น, no PostHog at all).
 *
 * A choice made in another tab reaches this one through the `storage` event, and analytics re-reads
 * the stored choice (refreshConsent) right before it starts or resumes PostHog.
 *
 * The static HTML always contains the banner; the pre-paint script in +html.tsx hides it when a
 * choice is stored (see headAnalyticsScript), so returning visitors never see it flash.
 */

let current: ConsentRecord | null | undefined;
/** False when the last choice could not be saved (blocked storage): it then holds for this tab only. */
let saved = true;
/** The last choice could not be saved, and an older stored one may remain (its removal unconfirmed). */
let olderStays = false;
let watching = false;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** The stored record; `undefined` when storage cannot be read. */
function readStored(): ConsentRecord | null | undefined {
  const store = storage();
  if (!store) return undefined;
  try {
    return parseConsent(store.getItem(CONSENT_KEY));
  } catch {
    return undefined;
  }
}

function same(a: ConsentRecord | null | undefined, b: ConsentRecord | null | undefined): boolean {
  return a === b || (!!a && !!b && a.choice === b.choice && a.at === b.at && a.v === b.v);
}

function notify() {
  for (const l of listeners) l();
}

function watchOtherTabs() {
  if (watching || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  watching = true;
  window.addEventListener('storage', (e) => {
    if (e.key !== null && e.key !== CONSENT_KEY) return;
    // Another tab saved a choice: it is the latest one, even if this tab could not save its own.
    const stored = readStored();
    if (stored === undefined) return;
    saved = true;
    olderStays = false;
    if (!same(stored, current)) {
      current = stored;
      notify();
    }
  });
}

/** The choice (read once from localStorage on the client, then kept in step with other tabs). */
export function getConsent(): ConsentRecord | null | undefined {
  if (current === undefined && typeof window !== 'undefined') {
    current = readStored() ?? null;
    watchOtherTabs();
  }
  return current;
}

/**
 * Reads the stored choice again (another tab may have changed it a moment ago) and tells the
 * subscribers if it changed. Analytics calls it before starting or resuming PostHog.
 */
export function refreshConsent(): ConsentRecord | null | undefined {
  if (typeof window === 'undefined') return current;
  if (current === undefined || !saved) return getConsent();
  const stored = readStored();
  if (stored !== undefined && !same(stored, current)) {
    current = stored;
    notify();
  }
  return current;
}

/** Saves the learner's choice on this device and tells the subscribers (analytics, the banner). */
export function setConsent(choice: ConsentChoice): void {
  current = makeConsent(choice, Date.now());
  watchOtherTabs();
  try {
    const store = storage();
    if (!store) throw new Error('no storage');
    store.setItem(CONSENT_KEY, JSON.stringify(current));
    saved = true;
  } catch {
    // Storage full or blocked: the choice holds for this tab only. An older stored choice must not
    // outlive it (a withdrawal that failed to save would otherwise turn PostHog on again in other
    // tabs and after a reload), so it is removed: with no stored choice the app asks again and
    // PostHog stays off.
    saved = false;
    // Only a confirmed absence lets the app promise to ask again; storage that cannot be reached now
    // may still hold an older choice for the next visit.
    olderStays = true;
    try {
      const store = storage();
      if (store) {
        store.removeItem(CONSENT_KEY);
        olderStays = store.getItem(CONSENT_KEY) !== null;
      }
    } catch {
      // removal not confirmed
    }
  }
  notify();
}

/** False when the current choice could not be saved on this device (it holds for this tab only). */
export function isConsentSaved(): boolean {
  return saved;
}

/** The current choice was not saved and an older stored one may remain (it would apply on reopening). */
export function olderConsentStays(): boolean {
  return !saved && olderStays;
}

export function subscribeConsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The choice, re-rendering on change. `undefined` during static rendering and hydration. */
export function useConsent(): ConsentRecord | null | undefined {
  return useSyncExternalStore(subscribeConsent, getConsent, () => undefined);
}
