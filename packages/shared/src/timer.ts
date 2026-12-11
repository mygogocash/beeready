/**
 * Mock-exam countdown. The timer is deadline-based: the screen stores the deadline (epoch ms) and
 * derives the remaining time from the clock on every tick, so a background tab, a slow phone or a
 * reload never stretches the exam.
 */

export function deadlineFrom(startMs: number, minutes: number): number {
  return startMs + Math.round(minutes * 60) * 1000;
}

/** Whole seconds left, rounded up, never negative. */
export function remainingSeconds(deadlineMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
}

export function isExpired(deadlineMs: number, nowMs: number): boolean {
  return nowMs >= deadlineMs;
}

/** "54:00", "0:59" style for under an hour is "00:59"; an hour or more is "1:02:03". */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export type TimerTone = 'normal' | 'warning' | 'danger';

/** Warning in the last 5 minutes (or last 20% for short exams), danger in the last minute. */
export function timerTone(remainingSec: number, totalSec: number): TimerTone {
  if (remainingSec <= 60) return 'danger';
  if (remainingSec <= Math.min(300, totalSec * 0.2)) return 'warning';
  return 'normal';
}

/** Seconds used, for the result screen. */
export function elapsedSeconds(startMs: number, endMs: number, limitSec: number): number {
  return Math.max(0, Math.min(limitSec, Math.round((endMs - startMs) / 1000)));
}
