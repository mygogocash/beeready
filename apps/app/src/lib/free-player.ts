import type { FreePlayerProfile } from '@beeready/shared';
import { randomHex } from './random-hex';

/**
 * The free daily exam's visitor: a random id kept in this browser (the ranking counts one play per
 * id a day) and the prescreen answers, asked once and reused on later days.
 */
const ID_KEY = 'bee-free-player';
const PROFILE_KEY = 'bee-free-profile';

function store(): Storage | null {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function freePlayerId(): string {
  const s = store();
  const old = s?.getItem(ID_KEY);
  if (old && /^[A-Za-z0-9_-]{8,64}$/.test(old)) return old;
  const id = 'fp_' + randomHex(16);
  s?.setItem(ID_KEY, id);
  return id;
}

/** null until the prescreen was answered (or skipped) once. */
export function savedFreeProfile(): FreePlayerProfile | null {
  try {
    const raw = store()?.getItem(PROFILE_KEY);
    return raw ? (JSON.parse(raw) as FreePlayerProfile) : null;
  } catch {
    return null;
  }
}

export function saveFreeProfile(p: FreePlayerProfile) {
  try {
    store()?.setItem(PROFILE_KEY, JSON.stringify(p));
  } catch {
    // Private mode: asked again next time.
  }
}
