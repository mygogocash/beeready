import { UNIT_PASS_PCT, starsFor } from './scoring';

export interface UnitProgress {
  unitId: string;
  bestPct: number;
  stars: number;
  attempts: number;
}

export type UnitState = 'done' | 'skipped' | 'current' | 'locked';

export interface PathNode {
  unitId: string;
  state: UnitState;
  stars: number;
  bestPct: number | null;
}

export function isUnitPassed(p: UnitProgress | undefined): boolean {
  return !!p && p.bestPct >= UNIT_PASS_PCT;
}

/**
 * States of a subject's units, in path order. Units are sequential: the first unit that is neither
 * passed nor skipped by the placement quiz is "current" (it shows the Start button), later ones are
 * locked unless already passed. `skipped` is how many leading units the placement quiz unlocked.
 */
export function pathStates(
  units: readonly { id: string }[],
  progress: Readonly<Record<string, UnitProgress | undefined>>,
  skipped = 0,
): PathNode[] {
  let currentAssigned = false;
  return units.map((u, i) => {
    const p = progress[u.id];
    const base = { unitId: u.id, stars: p?.stars ?? 0, bestPct: p ? p.bestPct : null };
    if (isUnitPassed(p)) return { ...base, state: 'done' as const };
    if (i < skipped) return { ...base, state: 'skipped' as const };
    if (!currentAssigned) {
      currentAssigned = true;
      return { ...base, state: 'current' as const };
    }
    return { ...base, state: 'locked' as const };
  });
}

/**
 * State of one unit on its subject's path, or undefined when the subject has no such unit. The
 * server only accepts a lesson for a unit that is not "locked" (done and skipped units can be
 * replayed; "current" is the next one to do).
 */
export function unitState(
  units: readonly { id: string }[],
  progress: Readonly<Record<string, UnitProgress | undefined>>,
  skipped: number,
  unitId: string,
): UnitState | undefined {
  return pathStates(units, progress, skipped).find((n) => n.unitId === unitId)?.state;
}

/** Best result of a unit after another attempt. */
export function mergeUnitProgress(prev: UnitProgress | undefined, unitId: string, pct: number): UnitProgress {
  const bestPct = Math.max(prev?.bestPct ?? 0, pct);
  return { unitId, bestPct, stars: starsFor(bestPct), attempts: (prev?.attempts ?? 0) + 1 };
}

export interface PlacementSubjectScore {
  subjectId: string;
  correct: number;
  total: number;
}

/**
 * How many leading units of each subject the placement quiz unlocks. The score is corrected for
 * guessing (25% with four choices), so random answers unlock nothing and a perfect score unlocks
 * every unit except the last.
 */
export function placementUnlocks(
  subjects: readonly { id: string; units: readonly unknown[] }[],
  scores: readonly PlacementSubjectScore[],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of subjects) {
    const sc = scores.find((x) => x.subjectId === s.id);
    if (!sc || sc.total <= 0 || s.units.length <= 1) {
      out[s.id] = 0;
      continue;
    }
    const pct = sc.correct / sc.total;
    const aboveChance = Math.max(0, (pct - 0.25) / 0.75);
    out[s.id] = Math.min(s.units.length - 1, Math.floor(aboveChance * (s.units.length - 1) + 1e-9));
  }
  return out;
}

export type PlacementLevel = 'beginner' | 'intermediate' | 'advanced';

export function placementLevel(pct: number): PlacementLevel {
  if (pct >= 75) return 'advanced';
  if (pct >= 40) return 'intermediate';
  return 'beginner';
}
