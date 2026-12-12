import { describe, expect, it } from 'vitest';

import {
  REVIEW_INTERVALS_DAYS,
  REVIEW_LEARNED_AFTER,
  type ReviewSchedule,
  addDays,
  bangkokDay,
  dueAfterPending,
  isReviewDue,
  nextReview,
  reviewMinutes,
} from '../src';

const D = '2026-12-12';

/** Reviews `answers` in order, each on the day the question is due (or on `day` for the first). */
function reviewInOrder(start: ReviewSchedule | null, answers: boolean[]): ReviewSchedule[] {
  const out: ReviewSchedule[] = [];
  let s = start;
  for (const correct of answers) {
    s = nextReview(s, correct, s?.dueDay ?? D, true);
    out.push(s!);
  }
  return out;
}

describe('mistake review: entering the queue', () => {
  it('a wrong answer anywhere puts the question in the queue, due the same day', () => {
    for (const fromReview of [false, true]) {
      expect(nextReview(null, false, D, fromReview)).toEqual({ step: 0, dueDay: D, learned: false });
    }
    expect(isReviewDue(nextReview(null, false, D, false), D)).toBe(true);
  });

  it('a correct answer outside a review changes nothing, queued or not', () => {
    expect(nextReview(null, true, D, false)).toBeNull();
    const queued: ReviewSchedule = { step: 1, dueDay: D, learned: false };
    expect(nextReview(queued, true, D, false)).toBe(queued);
  });

  it('a correct review of a question that is not queued changes nothing', () => {
    expect(nextReview(null, true, D, true)).toBeNull();
  });
});

describe('mistake review: intervals', () => {
  it('uses 1, 3 and 7 days', () => {
    expect(REVIEW_INTERVALS_DAYS).toEqual([1, 3, 7]);
    expect(REVIEW_LEARNED_AFTER).toBe(3);
  });

  it('each correct review of a due question moves it to the next interval', () => {
    const start = nextReview(null, false, D, false);
    const [first, second] = reviewInOrder(start, [true, true]);
    expect(first).toEqual({ step: 1, dueDay: addDays(D, 1), learned: false });
    expect(second).toEqual({ step: 2, dueDay: addDays(D, 1 + 3), learned: false });
  });

  it('counts the interval from the day of the review, not from the old due day', () => {
    // Due on D, reviewed 5 days late: next due 1 day after the review.
    const late = nextReview({ step: 0, dueDay: D, learned: false }, true, addDays(D, 5), true);
    expect(late).toEqual({ step: 1, dueDay: addDays(D, 6), learned: false });
  });

  it('a correct review before the due day changes nothing (no learning in one sitting)', () => {
    const s: ReviewSchedule = { step: 1, dueDay: addDays(D, 1), learned: false };
    expect(nextReview(s, true, D, true)).toBe(s);
    expect(isReviewDue(s, D)).toBe(false);
    expect(isReviewDue(s, addDays(D, 1))).toBe(true);
  });
});

describe('mistake review: reset', () => {
  it('a wrong review sends the question back to the first step, due the same day', () => {
    const [, second] = reviewInOrder(nextReview(null, false, D, false), [true, true]);
    const day = second!.dueDay;
    expect(nextReview(second!, false, day, true)).toEqual({ step: 0, dueDay: day, learned: false });
  });

  it('a mistake in a lesson or mock also resets a queued question', () => {
    const s: ReviewSchedule = { step: 2, dueDay: addDays(D, 3), learned: false };
    expect(nextReview(s, false, D, false)).toEqual({ step: 0, dueDay: D, learned: false });
  });

  it('after a reset it again takes 3 correct reviews in a row', () => {
    const states = reviewInOrder(nextReview(null, false, D, false), [true, true, false, true, true, true]);
    expect(states.map((s) => s.step)).toEqual([1, 2, 0, 1, 2, 3]);
    expect(states.map((s) => s.learned)).toEqual([false, false, false, false, false, true]);
  });
});

describe('mistake review: learned', () => {
  it('3 correct reviews in a row: learned, out of the queue', () => {
    const states = reviewInOrder(nextReview(null, false, D, false), [true, true, true]);
    const last = states[2]!;
    expect(last.step).toBe(3);
    expect(last.learned).toBe(true);
    // Never due again, even long after.
    expect(isReviewDue(last, addDays(D, 365))).toBe(false);
  });

  it('a learned question stays learned after a correct answer, and comes back after a mistake', () => {
    const learned: ReviewSchedule = { step: 3, dueDay: addDays(D, 7), learned: true };
    expect(nextReview(learned, true, addDays(D, 30), true)).toBe(learned);
    expect(nextReview(learned, true, addDays(D, 30), false)).toBe(learned);
    expect(nextReview(learned, false, addDays(D, 30), false)).toEqual({ step: 0, dueDay: addDays(D, 30), learned: false });
  });
});

describe('mistake review: Bangkok days and the minutes estimate', () => {
  it('a mistake at 23:30 in Bangkok is due on that Bangkok day, the next review the day after', () => {
    const lateEvening = Date.UTC(2026, 11, 12, 16, 30); // 23:30 in Bangkok
    const day = bangkokDay(lateEvening);
    expect(day).toBe('2026-12-12');
    const s = nextReview(null, false, day, false)!;
    const afterMidnight = bangkokDay(lateEvening + 60 * 60_000); // 00:30 the next Bangkok day
    expect(afterMidnight).toBe('2026-12-13');
    expect(nextReview(s, true, afterMidnight, true)).toEqual({ step: 1, dueDay: '2026-12-14', learned: false });
  });

  it('estimates a minute a question, at most one session of 20', () => {
    expect(reviewMinutes(0)).toBe(1);
    expect(reviewMinutes(3)).toBe(3);
    expect(reviewMinutes(45)).toBe(20);
  });
});

describe('the due count with sets not uploaded yet (dueAfterPending)', () => {
  const wrong = (questionId: string) => ({ questionId, correct: false });
  const right = (questionId: string) => ({ questionId, correct: true });

  it('a mistake becomes due once, even if it was due already', () => {
    expect(dueAfterPending(['a'], [{ kind: 'lesson', answers: [wrong('a'), wrong('b'), right('c')] }])).toEqual(['a', 'b']);
  });

  it('a right review answer clears a due question; outside a review it does not', () => {
    expect(dueAfterPending(['a', 'b'], [{ kind: 'review', answers: [right('a'), wrong('b')] }])).toEqual(['b']);
    expect(dueAfterPending(['a'], [{ kind: 'drill', answers: [right('a')] }])).toEqual(['a']);
  });

  it('a second right review of the same questions the same day clears nothing more', () => {
    const first = { kind: 'review' as const, answers: [right('a'), right('b')] };
    expect(dueAfterPending(['a', 'b', 'c'], [first, first])).toEqual(['c']);
  });

  it('a set the server already counted (its response was lost) changes nothing again', () => {
    // The review cleared a and got b wrong; the server's fresh list already says so.
    const review = { kind: 'review' as const, answers: [right('a'), wrong('b')] };
    expect(dueAfterPending(['b'], [review])).toEqual(['b']);
  });

  it('a mistake then a right review of it, in order, leaves it cleared', () => {
    expect(
      dueAfterPending([], [
        { kind: 'lesson', answers: [wrong('a')] },
        { kind: 'review', answers: [right('a')] },
      ]),
    ).toEqual([]);
  });
});
