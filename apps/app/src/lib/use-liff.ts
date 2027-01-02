import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { isLikelyLiffClient, loadLiff } from './liff-state';
import type { LiffStatus } from './liff.types';

const DISABLED_STATUS: LiffStatus = { state: 'disabled' };
let currentStatus: LiffStatus = DISABLED_STATUS;
let loadedUnsub: (() => void) | null = null;
let loading = false;
const listeners = new Set<() => void>();

function notify() {
  for (const l of listeners) l();
}

function ensureLoaded() {
  if (loading || loadedUnsub || Platform.OS !== 'web' || !isLikelyLiffClient()) return;
  loading = true;
  void loadLiff()
    .then((m) => {
      const next = m.getLiffStatus();
      if (next !== currentStatus) {
        currentStatus = next;
        notify();
      }
      loadedUnsub = m.subscribeLiff(() => {
        const updated = m.getLiffStatus();
        if (updated !== currentStatus) {
          currentStatus = updated;
          notify();
        }
      });
    })
    .catch(() => undefined)
    .finally(() => {
      loading = false;
    });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  ensureLoaded();
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): LiffStatus {
  return currentStatus;
}

function getServerSnapshot(): LiffStatus {
  return DISABLED_STATUS;
}

/** Current LIFF status. Server snapshot is `disabled` so static HTML and hydration agree. */
export function useLiffStatus(): LiffStatus {
  useEffect(() => {
    ensureLoaded();
  }, []);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
