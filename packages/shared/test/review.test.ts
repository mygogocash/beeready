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
  READ_OVERTAKEN,
  readUnchanged,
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
  const at0 = (dueDay = D): ReviewSchedule => ({ step: 0, dueDay, learned: false });

  it('a mistake becomes due once, even if it was due already', () => {
    expect(dueAfterPending(['a'], [{ id: 's1', kind: 'lesson', day: D, answers: [wrong('a'), wrong('b'), right('c')] }], D)).toEqual(['a', 'b']);
  });

  it('a right review answer clears a due question; outside a review it does not', () => {
    const schedules = { a: at0(), b: at0() };
    expect(dueAfterPending(['a', 'b'], [{ id: 's2', kind: 'review', day: D, answers: [right('a'), wrong('b')], schedules }], D)).toEqual(['b']);
    expect(dueAfterPending(['a'], [{ id: 's3', kind: 'drill', day: D, answers: [right('a')] }], D)).toEqual(['a']);
  });

  it('a second right review of the same questions the same day clears nothing more', () => {
    const first = { id: 's4', kind: 'review' as const, day: D, answers: [right('a'), right('b')], schedules: { a: at0(), b: at0() } };
    expect(dueAfterPending(['a', 'b', 'c'], [first, first], D)).toEqual(['c']);
  });

  it('a set the server already counted (its response was lost) changes nothing again', () => {
    // The review cleared a and got b wrong; the server's fresh list already says so.
    const review = { id: 's5', kind: 'review' as const, day: D, answers: [right('a'), wrong('b')], schedules: { a: at0(), b: at0() } };
    expect(dueAfterPending(['b'], [review], D)).toEqual(['b']);
  });

  it('a mistake then a right review of it, in order, leaves it cleared', () => {
    const sets = [
      { id: 's6', kind: 'lesson' as const, day: D, answers: [wrong('a')] },
      { id: 's7', kind: 'review' as const, day: D, answers: [right('a')], schedules: { a: at0() } },
    ];
    expect(dueAfterPending([], sets, D)).toEqual([]);
  });

  it('a review left unsent since an earlier day counts from that day: due again once its interval is over', () => {
    const fromStep0 = { id: 's8', kind: 'review' as const, day: D, answers: [right('a')], schedules: { a: at0() } };
    expect(dueAfterPending(['a'], [fromStep0], D)).toEqual([]);
    expect(dueAfterPending(['a'], [fromStep0], addDays(D, 1))).toEqual(['a']); // step 1: 1 day
    const fromStep1 = { ...fromStep0, schedules: { a: { step: 1, dueDay: D, learned: false } } };
    expect(dueAfterPending(['a'], [fromStep1], addDays(D, 1))).toEqual([]); // step 2: 3 days
    expect(dueAfterPending(['a'], [fromStep1], addDays(D, 3))).toEqual(['a']);
    // The third right answer: learned, never due again by itself.
    const fromStep2 = { ...fromStep0, schedules: { a: { step: 2, dueDay: D, learned: false } } };
    expect(dueAfterPending(['a'], [fromStep2], addDays(D, 30))).toEqual([]);
  });

  it('skips a set the server already counted, even when the question is due again since', () => {
    // A right review of a was saved (only its response was lost); then a mistake on another device
    // made a due again. The server's list says a is due; replaying the review must not clear it.
    const saved = { id: 'saved', kind: 'review' as const, day: D, answers: [right('a')], schedules: { a: at0() } };
    expect(dueAfterPending(['a'], [saved], D, ['saved'])).toEqual(['a']);
    expect(dueAfterPending(['a'], [saved], D, ['other'])).toEqual([]);
  });

  it('a right answer before the due day moves nothing', () => {
    const early = { id: 's9', kind: 'review' as const, day: D, answers: [right('a')], schedules: { a: at0(addDays(D, 2)) } };
    expect(dueAfterPending(['a'], [early], addDays(D, 2))).toEqual(['a']);
  });
});

describe('reading the queue while a sync writes (readUnchanged)', () => {
  it('returns the first read when nothing was written meanwhile', async () => {
    let reads = 0;
    expect(await readUnchanged(async () => ++reads, () => 0)).toBe(1);
  });

  it('reads again when a write landed during the read, and returns the newer read', async () => {
    let version = 0;
    let reads = 0;
    // The first read races a sync (the version moves while it is out); the second does not.
    const read = async () => {
      reads += 1;
      if (reads === 1) version += 1;
      return `read ${reads}`;
    };
    expect(await readUnchanged(read, () => version)).toBe('read 2');
  });

  it('throws a retryable error when every read raced a write, never an out-of-date value', async () => {
    let version = 0;
    let reads = 0;
    const read = async () => {
      reads += 1;
      return ++version;
    };
    await expect(readUnchanged(read, () => version, 3)).rejects.toThrow(READ_OVERTAKEN);
    expect(reads).toBe(3);
  });
});
