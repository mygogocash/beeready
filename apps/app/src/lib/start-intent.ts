import { useEffect, useState } from 'react';

/**
 * "เริ่มทำชุดเต็มฟรี" on the free result (/free): the visitor asked for a full set, so signing up opens the first
 * one's intro page instead of Home. Kept in this browser for an hour, so it survives the LINE, Google, Apple and
 * phone sign-in round trips (like the picked package in plan-intent.ts, which it replaces and which replaces it).
 * Every sign-in path ends on register or on /kru; whichever sees it first uses it, once.
 */
const KEY = 'beeready.start-intent';
const TTL_MS = 60 * 60 * 1000;

/** Pure parser (exported for unit tests): whether the stored value is a full-set start that is still fresh. */
export function parseStartIntent(raw: string | null, now: number): boolean {
  if (!raw) return false;
  try {
    const v = JSON.parse(raw) as { start?: unknown; at?: unknown } | null;
    return v !== null && typeof v === 'object' && v.start === 'full-set' && typeof v.at === 'number' && now >= v.at && now - v.at <= TTL_MS;
  } catch {
    return false;
  }
}

export function saveStartIntent(): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify({ start: 'full-set', at: Date.now() }));
  } catch {
    // Storage blocked: signing up leads to Home, as usual.
  }
}

export function hasStartIntent(): boolean {
  try {
    return parseStartIntent(globalThis.localStorage?.getItem(KEY) ?? null, Date.now());
  } catch {
    return false;
  }
}

export function clearStartIntent(): void {
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // nothing kept
  }
}

/** The full-set start, read after mount (the static HTML cannot know it), and a way to end it (used, or it failed). */
export function useStartIntent(): [boolean, () => void] {
  const [start, setStart] = useState(false);
  useEffect(() => setStart(hasStartIntent()), []);
  return [start, () => setStart(false)];
}
