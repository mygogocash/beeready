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
  try {
    const old = s?.getItem(ID_KEY);
    if (old && /^[A-Za-z0-9_-]{8,64}$/.test(old)) return old;
  } catch {
    // Private mode / blocked storage: fall through to ephemeral id.
  }
  const id = 'fp_' + randomHex(16);
  try {
    s?.setItem(ID_KEY, id);
  } catch {
    // Private mode / quota exceeded: keep id for this session.
  }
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

/** A round in progress, kept so a refresh mid-round does not lose the answers. */
const ROUND_KEY = 'bee-free-round';
export interface FreeRoundProgress {
  round: number;
  answers: (number | null)[];
  index: number;
  startedAt: number;
}

export function saveFreeRoundProgress(p: FreeRoundProgress): void {
  try {
    store()?.setItem(ROUND_KEY, JSON.stringify(p));
  } catch {
    // storage full or blocked: the round just is not kept
  }
}

/** The saved progress of this round, or null (another round, nothing saved, or damaged data). */
export function savedFreeRoundProgress(round: number, questions: number): FreeRoundProgress | null {
  try {
    const raw = store()?.getItem(ROUND_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as FreeRoundProgress;
    const ok =
      p && p.round === round && Array.isArray(p.answers) && p.answers.length === questions &&
      p.answers.every((a) => a === null || (Number.isInteger(a) && a >= 0 && a < 10)) &&
      Number.isInteger(p.index) && p.index >= 0 && p.index < questions && Number.isFinite(p.startedAt);
    return ok ? p : null;
  } catch {
    return null;
  }
}

export function clearFreeRoundProgress(): void {
  try {
    store()?.removeItem(ROUND_KEY);
  } catch {
    // nothing to clear
  }
}
