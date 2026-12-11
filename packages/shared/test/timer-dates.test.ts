import { describe, expect, it } from 'vitest';

import {
  addDays,
  bangkokDay,
  daysBetween,
  daysUntilExam,
  deadlineFrom,
  elapsedSeconds,
  formatClock,
  formatThaiDate,
  isDayKey,
  isExpired,
  proportionalMinutes,
  remainingSeconds,
  timerTone,
} from '../src';

describe('timer', () => {
  const start = Date.UTC(2026, 11, 11, 2, 0, 0);

  it('derives the remaining time from a fixed deadline', () => {
    const deadline = deadlineFrom(start, 54);
    expect(deadline - start).toBe(54 * 60 * 1000);
    expect(remainingSeconds(deadline, start)).toBe(3240);
    expect(remainingSeconds(deadline, start + 500)).toBe(3240); // rounds up
    expect(remainingSeconds(deadline, start + 1000)).toBe(3239);
    expect(remainingSeconds(deadline, deadline + 5000)).toBe(0);
    expect(isExpired(deadline, deadline - 1)).toBe(false);
    expect(isExpired(deadline, deadline)).toBe(true);
  });

  it('formats the clock', () => {
    expect(formatClock(3240)).toBe('54:00');
    expect(formatClock(59)).toBe('00:59');
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(-3)).toBe('00:00');
    expect(formatClock(3723)).toBe('1:02:03');
    expect(formatClock(10800)).toBe('3:00:00');
  });

  it('warns in the last five minutes and alarms in the last minute', () => {
    expect(timerTone(3000, 3240)).toBe('normal');
    expect(timerTone(300, 3240)).toBe('warning');
    expect(timerTone(61, 3240)).toBe('warning');
    expect(timerTone(60, 3240)).toBe('danger');
    // Short exams warn in the last 20%.
    expect(timerTone(100, 600)).toBe('warning');
    expect(timerTone(200, 600)).toBe('normal');
  });

  it('scales the mock timer to the real exam (180 minutes for 100 questions)', () => {
    expect(proportionalMinutes(30, 100, 180)).toBe(54);
    expect(proportionalMinutes(10, 100, 180)).toBe(18);
    expect(proportionalMinutes(1, 1000, 180)).toBe(1);
  });

  it('caps elapsed time at the limit', () => {
    expect(elapsedSeconds(start, start + 90_400, 3240)).toBe(90);
    expect(elapsedSeconds(start, start + 99_999_999, 3240)).toBe(3240);
    expect(elapsedSeconds(start, start - 10, 3240)).toBe(0);
  });
});

describe('Bangkok days', () => {
  it('rolls over at midnight Bangkok time (17:00 UTC)', () => {
    expect(bangkokDay(Date.UTC(2026, 11, 11, 16, 59, 59))).toBe('2026-12-11');
    expect(bangkokDay(Date.UTC(2026, 11, 11, 17, 0, 0))).toBe('2026-12-12');
  });

  it('does day arithmetic across months and years', () => {
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
  });

  it('counts days until the exam in Bangkok days', () => {
    const now = Date.UTC(2026, 11, 11, 18, 0, 0); // 01:00 on 12 Dec in Bangkok
    expect(daysUntilExam('2026-12-12', now)).toBe(0);
    expect(daysUntilExam('2027-03-27', now)).toBe(105);
    expect(daysUntilExam('2026-12-01', now)).toBe(-11);
    expect(daysUntilExam(null, now)).toBeNull();
    expect(daysUntilExam('2027-02-30', now)).toBeNull();
  });

  it('validates and formats day keys in Buddhist Era', () => {
    expect(isDayKey('2027-03-27')).toBe(true);
    expect(isDayKey('2027-3-27')).toBe(false);
    expect(isDayKey('2027-02-29')).toBe(false);
    expect(isDayKey(20270327)).toBe(false);
    expect(formatThaiDate('2027-03-27')).toBe('27 มี.ค. 2570');
  });
});
