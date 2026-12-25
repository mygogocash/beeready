import { addDays, daysBetween, isDayKey } from './dates';

export interface StreakInfo {
  /** Consecutive practice days ending today, or ending yesterday if today has no practice yet. */
  current: number;
  longest: number;
  practisedToday: boolean;
  /** True when the streak is alive only because of yesterday: practise today to keep it. */
  atRisk: boolean;
}

/**
 * Streak from the set of Bangkok days with at least one finished practice set.
 * `activeDays` may be unsorted and contain duplicates; days after `today` are ignored.
 */
export function computeStreak(activeDays: readonly string[], today: string): StreakInfo {
  if (!isDayKey(today)) return { current: 0, longest: 0, practisedToday: false, atRisk: false };
  const days = [...new Set(activeDays)].filter((d) => isDayKey(d) && daysBetween(d, today) >= 0).sort();
  const set = new Set(days);

  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of days) {
    run = prev !== null && daysBetween(prev, d) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }

  const practisedToday = set.has(today);
  let cursor = practisedToday ? today : addDays(today, -1);
  let current = 0;
  while (set.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }
  return { current, longest, practisedToday, atRisk: !practisedToday && current > 0 };
}
