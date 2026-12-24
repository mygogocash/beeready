// Calls a page started before `me` answered (Home): kept for a moment and handed to the page when
// it asks for the same learner, so the page does not start them again after /me.
const early = new Map<string, { owner: string; at: number; promise: Promise<unknown> }>();
const EARLY_MAX_AGE_MS = 15_000;
/** Starts `load` now for `owner` (a guess from this device) unless it is already running. */
export function startEarly(key: string, owner: string, load: () => Promise<unknown>) {
  const hit = early.get(key);
  if (hit && hit.owner === owner && Date.now() - hit.at < EARLY_MAX_AGE_MS) return;
  const promise = load();
  promise.catch(() => undefined); // an answer nobody asked for is not an error
  early.set(key, { owner, at: Date.now(), promise });
}
/** The call started early for this learner, once; else a fresh one. */
export function takeEarly<T>(key: string, owner: string, load: () => Promise<T>): Promise<T> {
  const hit = early.get(key);
  early.delete(key);
  if (hit && hit.owner === owner && Date.now() - hit.at < EARLY_MAX_AGE_MS) return hit.promise as Promise<T>;
  return load();
}
