import { useSyncExternalStore } from 'react';

import { errorMessage } from './kru-api';

/**
 * One toast at a time for the ครูผู้ช่วย pages: a failed action that has no form of its own to show
 * the message in (reading progress, a quiz check, deleting a mark, social sign-in, saving ink on
 * the device). It stays 5 s, or until closed; a new one replaces it.
 */
export type KruToastState = { id: number; text: string; tone: 'error' | 'info' | 'done'; line?: string } | null;

let current: KruToastState = null;
let seq = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function showToast(text: string, tone: 'error' | 'info' | 'done' = 'info', line?: string) {
  if (timer) clearTimeout(timer);
  current = { id: ++seq, text, tone, line };
  emit();
  timer = setTimeout(hideToast, 5000);
}

/** A confirmation (saved, signed in, password changed): the approved cocoa toast at the top. */
export function showDone(title: string, line?: string) {
  showToast(title, 'done', line);
}

/** Shows the learner-facing message for a failure (see errorMessage). */
export function toastError(e: unknown, fallback?: string) {
  showToast(errorMessage(e, fallback), 'error');
}

export function hideToast() {
  if (timer) clearTimeout(timer);
  timer = null;
  current = null;
  emit();
}

export function useKruToast(): KruToastState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => null,
  );
}
