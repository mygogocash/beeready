import { addDays } from './dates';
import type { AttemptKind } from './scoring';

/**
 * Mistake review: questions answered wrong come back until they are learned (simple spaced
 * repetition, one schedule per question, in Bangkok calendar days).
 *
 * - A wrong answer in a lesson, drill, placement quiz or mock exam (an unanswered question counts
 *   as wrong) puts the question in the review queue, due the same day. A question that is already
 *   queued, or was learned before, starts again from the first step.
 * - A correct review of a due question moves it to the next interval: due again 1 day later, then
 *   3 days later. The third correct review in a row would move it to the 7-day step; it counts as
 *   learned instead and leaves the queue (REVIEW_LEARNED_AFTER).
 * - A wrong review resets it: first step, due the same day.
 * - A correct review of a question that is not due yet (reviewed early, e.g. again from a results
 *   page) changes nothing, so a question cannot be learned in one sitting.
 *
 * The server keeps only question IDs and these schedules (never answers), in the user's Durable
 * Object. The app uses the same rules to show the end-of-review screen before the server answers.
 */

/** Days until the next review after the 1st, 2nd and 3rd correct review in a row. */
export const REVIEW_INTERVALS_DAYS = [1, 3, 7] as const;
/** Correct reviews in a row after which a question counts as learned and leaves the queue. */
export const REVIEW_LEARNED_AFTER = REVIEW_INTERVALS_DAYS.length;
/** Questions in one review session of the due queue (GET /api/review returns at most this many). */
export const REVIEW_SESSION_MAX = 20;
/**
 * Most questions one review attempt may hold: a review of one mock exam's mistakes (from its
 * results page) can be the whole 30-question mock.
 */
export const REVIEW_SET_MAX = 30;
/** For the "about N minutes" estimate on the review card. */
export const REVIEW_MINUTES_PER_QUESTION = 1;

export interface ReviewSchedule {
  /** Correct reviews in a row since the last mistake (0 after a mistake). */
  step: number;
  /** Bangkok day key ("YYYY-MM-DD") from which the question is due. */
  dueDay: string;
  /** True once learned: the question has left the queue (a later mistake brings it back). */
  learned: boolean;
}

/**
 * The schedule after one answer given on `day`.
 * - `fromReview`: the answer was given in a review session. Outside reviews only mistakes count:
 *   a correct answer in a lesson or mock leaves the schedule as it is.
 * Returns null when the question is not in the queue and nothing puts it there.
 */
export function nextReview(
  prev: ReviewSchedule | null,
  correct: boolean,
  day: string,
  fromReview: boolean,
): ReviewSchedule | null {
  if (!correct) return { step: 0, dueDay: day, learned: false };
  if (!fromReview || !prev || prev.learned || prev.dueDay > day) return prev;
  const step = prev.step + 1;
  const interval = REVIEW_INTERVALS_DAYS[Math.min(step, REVIEW_INTERVALS_DAYS.length) - 1]!;
  return { step, dueDay: addDays(day, interval), learned: step >= REVIEW_LEARNED_AFTER };
}

/** True when the question is in the queue and due on `today`. */
export function isReviewDue(s: ReviewSchedule | null | undefined, today: string): boolean {
  return !!s && !s.learned && s.dueDay <= today;
}

/** Rough minutes for a review session of `count` due questions (one session holds at most 20). */
export function reviewMinutes(count: number): number {
  return Math.max(1, Math.round(Math.min(count, REVIEW_SESSION_MAX) * REVIEW_MINUTES_PER_QUESTION));
}

/** A set not on the server yet, as dueAfterPending() needs it. */
export interface PendingReviewInput {
  /** The attempt ID (a set the server already counted is skipped). */
  id: string;
  kind: AttemptKind;
  /** The Bangkok day the set was finished. */
  day: string;
  answers: readonly { questionId: string; correct: boolean }[];
  /** Reviews: the schedules of its questions when the round started (from GET /api/review). */
  schedules?: Readonly<Record<string, ReviewSchedule>>;
}

/**
 * Today's due questions once the sets not on the server yet are in, by the server's rules: a
 * mistake is due (again) on the day of the set, and a right answer in a review moves the question
 * by nextReview() from the day of the set, which may already be today again (a review left
 * unsent since yesterday). It works on the set of due IDs, so a set the server already counted
 * twice in one day moves once. Sets in `counted` (the server's recentAttemptIds) are already in
 * `dueIds` and are skipped: replaying one could undo what happened after it (a mistake on another
 * device making the question due again).
 */
export function dueAfterPending(
  dueIds: readonly string[],
  sets: readonly PendingReviewInput[],
  today: string,
  counted: readonly string[] = [],
): string[] {
  const due = new Set(dueIds);
  const skip = new Set(counted);
  for (const set of sets) {
    if (skip.has(set.id)) continue;
    for (const a of set.answers) {
      if (!a.correct) {
        due.add(a.questionId);
        continue;
      }
      if (set.kind !== 'review' || !due.has(a.questionId)) continue;
      const prev = set.schedules?.[a.questionId];
      // Without the schedule (a set saved by an older app), assume it moved past today.
      const next = prev ? nextReview(prev, true, set.day, true) : null;
      if (prev && next === prev) continue; // answered before its due day: nothing moves
      if (next && !next.learned && next.dueDay <= today) continue; // due again already
      due.delete(a.questionId);
    }
  }
  return [...due];
}

/** Thrown by readUnchanged() when every read raced a write (retry later). */
export const READ_OVERTAKEN = 'read_overtaken';

/**
 * Reads until no write landed while the read was out: `version` is bumped by every write that
 * replaces what the read returns. After `tries` reads that all raced a write it throws
 * Error(READ_OVERTAKEN) rather than return a value that may be out of date.
 */
export async function readUnchanged<T>(read: () => Promise<T>, version: () => number, tries = 3): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const before = version();
    const value = await read();
    if (version() === before) return value;
  }
  throw new Error(READ_OVERTAKEN);
}
