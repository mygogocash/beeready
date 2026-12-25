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
let inFlightOwner: string | undefined;
let noticeGen = 0;
let lastLoad = 0;
let owner: string | null = null;
let activeConsumers = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let appStateSub: { remove(): void } | null = null;

function set(next: Partial<State>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

export function refreshNotices(force = false, forOwner?: string): Promise<void> {
  if (forOwner && owner !== forOwner) {
    clearNotices();
    owner = forOwner;
  }
  const reqOwner = forOwner ?? owner ?? undefined;
  if (inFlight && inFlightOwner === reqOwner) return inFlight;
  if (!force && Date.now() - lastLoad < 15_000 && (!forOwner || forOwner === owner)) return Promise.resolve();
  const gen = noticeGen;
  inFlightOwner = reqOwner;
  const p = kruApi
    .notices(reqOwner)
    .then((r) => {
      if (gen !== noticeGen || inFlight !== p) return;
      lastLoad = Date.now();
      set({ items: r.items, unread: r.unread, error: false });
    })
    .catch(() => {
      if (gen !== noticeGen || inFlight !== p) return;
      set({ error: true });
    })
    .finally(() => {
      if (inFlight === p) {
        inFlight = null;
        inFlightOwner = undefined;
      }
    });
  inFlight = p;
  return p;
}

/** Marks notices read here at once, and on the server (all of them without `ids`). */
export async function readNotices(ids?: string[], forOwner?: string): Promise<void> {
  if (owner !== null && forOwner && owner !== forOwner) return;
  const reqOwner = forOwner ?? owner ?? undefined;
  const now = Date.now();
  const hit = (n: Notice) => !n.readAt && (!ids || ids.includes(n.id));
  const items = state.items?.map((n) => (hit(n) ? { ...n, readAt: now } : n)) ?? null;
  set({ items, unread: items ? items.filter((n) => !n.readAt).length : 0 });
  await kruApi.readNotices(ids, reqOwner).catch(() => undefined);
}

/** Forget the inbox (sign-out or account switch). */
export function clearNotices() {
  noticeGen += 1;
  inFlight = null;
  inFlightOwner = undefined;
  lastLoad = 0;
  owner = null;
  set({ items: null, unread: 0, error: false });
}

function startPolling() {
  activeConsumers += 1;
  if (activeConsumers !== 1) return;
  pollTimer = setInterval(() => void refreshNotices(), 120_000);
  if (typeof AppState?.addEventListener === 'function') {
    appStateSub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshNotices(true);
    });
  }
}

function stopPolling() {
  activeConsumers = Math.max(0, activeConsumers - 1);
  if (activeConsumers !== 0) return;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  appStateSub?.remove();
  appStateSub = null;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** The inbox of `userId` (null = signed out). Loads on mount and keeps itself fresh. */
export function useNotices(userId: string | null | undefined): State {
  const enabled = !!userId;
  useEffect(() => {
    if (!userId) return;
    // Another account signed in on this device: never show the last one's inbox.
    if (owner !== userId) {
      clearNotices();
      owner = userId;
    }
    void refreshNotices(false, userId);
    startPolling();
    return stopPolling;
  }, [userId]);
  const snap = useSyncExternalStore(subscribe, () => state, () => state);
  return enabled ? snap : { items: null, unread: 0, error: false };
}
