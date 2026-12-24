import { createContext, useContext, useSyncExternalStore } from 'react';

/**
 * How lessons look (L, 2026-12-24): plain (key words bold only) or marked (a soft highlighter stroke behind them).
 * One setting for reading on screen and for printing, kept on this device.
 */
export type ReadMode = 'plain' | 'mark';
const KEY = 'beeready.read-mode';

let current: ReadMode | null = null;
const listeners = new Set<() => void>();

export function readMode(): ReadMode {
  if (current === null) {
    try {
      current = globalThis.localStorage?.getItem(KEY) === 'plain' ? 'plain' : 'mark';
    } catch {
      current = 'mark';
    }
  }
  return current;
}

export function setReadMode(mode: ReadMode): void {
  current = mode;
  try {
    globalThis.localStorage?.setItem(KEY, mode);
  } catch {
    // Storage blocked: the choice lasts until the page closes.
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** The learner's choice; every page that shows it follows a change at once. */
export const useReadMode = (): ReadMode => useSyncExternalStore(subscribe, readMode, () => 'mark');

/** Set by the lesson page around its text. null elsewhere: other pages keep their own highlight. */
export const LessonMarks = createContext<ReadMode | null>(null);
export const useLessonMarks = () => useContext(LessonMarks);
