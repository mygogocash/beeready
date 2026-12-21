import type { Notice } from '@beeready/shared';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { kruApi } from './kru-api';

/**
 * The inbox, shared by the header bell (website), the แจ้งเตือน tab (phone app, LINE mini app) and
 * the inbox page: one fetch, refreshed when a page opens, when the app comes back to the front and
 * every 2 minutes while it is open.
 */
type State = { items: Notice[] | null; unread: number; error: boolean };
let state: State = { items: null, unread: 0, error: false };
const listeners = new Set<() => void>();
let inFlight: Promise<void> | null = null;
let lastLoad = 0;

function set(next: Partial<State>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

export function refreshNotices(force = false): Promise<void> {
  if (inFlight) return inFlight;
  if (!force && Date.now() - lastLoad < 15_000) return Promise.resolve();
  inFlight = kruApi
    .notices()
    .then((r) => {
      lastLoad = Date.now();
      set({ items: r.items, unread: r.unread, error: false });
    })
    .catch(() => set({ error: true }))
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Marks notices read here at once, and on the server (all of them without `ids`). */
export async function readNotices(ids?: string[]): Promise<void> {
  const now = Date.now();
  const hit = (n: Notice) => !n.readAt && (!ids || ids.includes(n.id));
  const items = state.items?.map((n) => (hit(n) ? { ...n, readAt: now } : n)) ?? null;
  set({ items, unread: items ? items.filter((n) => !n.readAt).length : 0 });
  await kruApi.readNotices(ids).catch(() => undefined);
}

/** Forget the inbox (sign-out). */
export function clearNotices() {
  lastLoad = 0;
  set({ items: null, unread: 0, error: false });
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

let owner: string | null = null;

/** The inbox of `userId` (null = signed out). Loads on mount and keeps itself fresh. */
export function useNotices(userId: string | null | undefined): State {
  const enabled = !!userId;
  useEffect(() => {
    if (!userId) return;
    // Another account signed in on this device: never show the last one's inbox.
    if (owner !== userId) {
      owner = userId;
      clearNotices();
    }
    void refreshNotices();
    const t = setInterval(() => void refreshNotices(), 120_000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshNotices(true);
    });
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [userId]);
  const snap = useSyncExternalStore(subscribe, () => state, () => state);
  return enabled ? snap : { items: null, unread: 0, error: false };
}
