/**
 * Merging test answers kept on several pages (tabs) or saved by them: per question, the later change
 * wins, also a change back to an earlier answer. Each answer and flag carries the time it was
 * changed (`at`), so a merge needs no common origin and gives the same result in any order.
 */
import type { KruAttemptState } from './api';

export const EMPTY_ATTEMPT_STATE: KruAttemptState = { answers: {}, flagged: [], current: 0 };

const answerKey = (id: string) => `a:${id}`;
const flagKey = (id: string) => `f:${id}`;

/** Most stamps a state keeps: two per question, far above any set's size. */
export const MAX_ATTEMPT_STAMPS = 1000;

/** Ceiling for accepted timestamps, leaving headroom so `newest + 1` stays a safe integer. */
export const MAX_ATTEMPT_STAMP = Number.MAX_SAFE_INTEGER - 1_000_000;

/**
 * `next` with every answer and flag that differs from `prev` stamped `now` (or just after the
 * newest stamp held by `prev` or `next`, so a slow clock can't make a change older than one before it).
 */
export function stampChanges(prev: KruAttemptState, next: KruAttemptState, now: number): KruAttemptState {
  const at = { ...(prev.at ?? {}), ...(next.at ?? {}) };
  let newest = 0;
  for (const v of Object.values(prev.at ?? {})) if (v > newest) newest = v;
  for (const v of Object.values(next.at ?? {})) if (v > newest) newest = v;
  const t = Math.max(now, newest + 1);
  for (const id of new Set([...Object.keys(prev.answers), ...Object.keys(next.answers)])) {
    if ((prev.answers[id] ?? null) !== (next.answers[id] ?? null)) at[answerKey(id)] = t;
  }
  const before = new Set(prev.flagged);
  const after = new Set(next.flagged);
  for (const id of new Set([...before, ...after])) {
    if (before.has(id) !== after.has(id)) at[flagKey(id)] = t;
  }
  return { ...next, at };
}

/**
 * The two states merged: per answer and per flag, the side changed later (no stamp counts as never
 * changed). Two different edits with the same time (e.g. after a clock was set back) are decided by
 * their values, so the result doesn't depend on which side is which: the higher choice wins, and a
 * flag beats no flag. With no stamps on either side `theirs` wins, as before. The question shown is
 * `mine`'s.
 */
export function mergeAttemptStates(mine: KruAttemptState, theirs: KruAttemptState | null): KruAttemptState {
  const other = theirs ?? EMPTY_ATTEMPT_STATE;
  const ma = mine.at ?? {};
  const ta = other.at ?? {};
  /** mine's side wins: changed later, or at the same time with `mineFirst` (the value tie-break). */
  const wins = (key: string, mineFirst: boolean) => {
    const m = ma[key] ?? 0;
    const t = ta[key] ?? 0;
    return m > t || (m === t && m > 0 && mineFirst);
  };
  const rank = (v: number | null | undefined) => (typeof v === 'number' ? v : -1);
  const answers: Record<string, number | null> = {};
  const at: Record<string, number> = {};
  for (const id of new Set([...Object.keys(mine.answers), ...Object.keys(other.answers)])) {
    const key = answerKey(id);
    const v = wins(key, rank(mine.answers[id]) > rank(other.answers[id])) ? mine.answers[id] : other.answers[id];
    if (v !== undefined) answers[id] = v;
  }
  const mf = new Set(mine.flagged);
  const tf = new Set(other.flagged);
  const flagged = [...new Set([...mf, ...tf])].filter((id) => (wins(flagKey(id), mf.has(id) && !tf.has(id)) ? mf : tf).has(id));
  for (const key of new Set([...Object.keys(ma), ...Object.keys(ta)])) at[key] = Math.max(ma[key] ?? 0, ta[key] ?? 0);
  return { answers, flagged, current: mine.current, at };
}

/** Stamps from a request: whole numbers for the attempt's own question keys only, or null if malformed. */
export function parseAttemptStamps(v: unknown, questionIds: ReadonlySet<string>): Record<string, number> | null {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) return null;
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length > MAX_ATTEMPT_STAMPS) return null;
  const out: Record<string, number> = {};
  for (const [k, t] of entries) {
    const id = k.slice(2);
    if (!(k.startsWith('a:') || k.startsWith('f:')) || !questionIds.has(id)) return null;
    if (typeof t !== 'number' || !Number.isSafeInteger(t) || t < 0 || t > MAX_ATTEMPT_STAMP) return null;
    out[k] = t;
  }
  return out;
}

/**
 * Whether `merged` holds anything `saved` lacks: a different answer or flag, or a later change time
 * for one. A change back to the saved answer counts too: its newer time must reach the server, or an
 * older copy kept on another page could bring the earlier answer back in a later merge.
 */
export function holdsNewer(merged: KruAttemptState, saved: KruAttemptState | null): boolean {
  const o = saved ?? EMPTY_ATTEMPT_STATE;
  for (const id of new Set([...Object.keys(merged.answers), ...Object.keys(o.answers)])) {
    if ((merged.answers[id] ?? null) !== (o.answers[id] ?? null)) return true;
  }
  const fm = new Set(merged.flagged);
  const fo = new Set(o.flagged);
  if (fm.size !== fo.size || [...fm].some((x) => !fo.has(x))) return true;
  const sa = o.at ?? {};
  return Object.entries(merged.at ?? {}).some(([k, t]) => t > (sa[k] ?? 0));
}
