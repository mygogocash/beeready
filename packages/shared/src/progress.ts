import type { Readiness, TopicStat } from './readiness';
import type { AnswerReveal } from './content';
import type { AnswerInput, AttemptKind, ScoredAnswer, SubjectScore, TopicScore } from './scoring';
import type { StreakInfo } from './streak';
import type { UnitProgress } from './path';

export type StartMode = 'scratch' | 'placement';
export const DAILY_GOALS = [10, 20, 30] as const;
export type DailyGoal = (typeof DAILY_GOALS)[number];

/** Onboarding answers plus placement result. Stored in the user's Durable Object and locally. */
export interface Profile {
  examId: string;
  /** "YYYY-MM-DD" (Gregorian) or null when the user does not know it yet. */
  examDate: string | null;
  startMode: StartMode;
  dailyGoal: DailyGoal;
  /** Leading units per subject unlocked by the placement quiz. */
  unlocked: Record<string, number>;
  placementPct: number | null;
  updatedAt: number;
}

/** POST /api/attempts: one finished practice set, lesson or mock exam, saved in one write. */
export interface AttemptRequest {
  /** Client-generated UUID. Re-sending the same ID is a no-op (safe retries). */
  id: string;
  kind: AttemptKind;
  examId: string;
  /** Unit ID for lessons, mock ID for mock exams, "placement", "drill" or "review". */
  setId: string;
  startedAt: number;
  finishedAt: number;
  answers: AnswerInput[];
}

export interface AttemptSummary {
  id: string;
  kind: AttemptKind;
  setId: string;
  finishedAt: number;
  day: string;
  total: number;
  correct: number;
  pct: number;
  xp: number;
  durationSec: number;
  bySubject: SubjectScore[];
  byTopic: TopicScore[];
}

export interface ProgressSummary {
  userId: string;
  profile: Profile | null;
  xp: number;
  streak: StreakInfo;
  today: { day: string; questions: number; correct: number; xp: number };
  totals: { questions: number; correct: number; seconds: number; attempts: number; mocks: number };
  units: Record<string, UnitProgress>;
  topics: TopicStat[];
  readiness: Readiness | null;
  recentMocks: AttemptSummary[];
  /** The mistake-review queue (see review.ts). */
  review: ReviewSummary;
  updatedAt: number;
}

/** Counts of the user's mistake-review queue. */
export interface ReviewSummary {
  /** Questions due today or earlier (Bangkok days). */
  due: number;
  /** Earliest day after today on which a queued question becomes due; null when none. */
  nextDueDay: string | null;
  /** Questions in the queue (due or not), learned ones excluded. */
  queued: number;
  /** Questions learned: reviewed correctly 3 times in a row, out of the queue. */
  learned: number;
}

/** One due question of GET /api/review. */
export interface ReviewDueItem {
  questionId: string;
  /** Correct reviews in a row so far (0 to 2). */
  step: number;
  dueDay: string;
}

/**
 * GET /api/review: the queue's counts and today's due questions, oldest first, at most
 * REVIEW_SESSION_MAX. IDs and schedules only: answers come from GET /api/check, one at a time.
 */
export interface ReviewQueueResponse extends ReviewSummary {
  /** The Bangkok day the queue was read for. */
  today: string;
  questionIds: string[];
  /** The same questions with their schedules. */
  items: ReviewDueItem[];
}

export interface RecordAttemptResponse {
  attempt: AttemptSummary;
  summary: ProgressSummary;
  /** True when this attempt ID had already been saved; nothing was counted twice. */
  duplicate: boolean;
  /**
   * Server-scored sets only (SERVER_SCORED_KINDS: mock exams and placement): each question of the
   * set as scored, with its answer and explanation, for the results screen. The browser has no
   * answer key, so this is how it learns the score of these sets.
   */
  review?: ReviewItem[];
}

/** Kinds the browser cannot score itself: no feedback until submit, then the server's score. */
export const SERVER_SCORED_KINDS: readonly AttemptKind[] = ['mock', 'placement'];

/** One question of a submitted mock exam or placement quiz, with its answer revealed. */
export interface ReviewItem extends ScoredAnswer, AnswerReveal {}

/**
 * GET /api/check?q=<questionId>&c=<choice>: practice-mode feedback for one answer. Practice
 * questions (the subject packs) can always be checked. A mock-exam question can be checked only
 * once it is in the user's review queue, which happens when a submitted mock has revealed it.
 */
export interface CheckResponse extends AnswerReveal {
  questionId: string;
  choice: number;
  correct: boolean;
}

export const REPORT_REASONS = ['wrong-answer', 'unclear', 'typo', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export interface ReportRequest {
  questionId: string;
  reason: ReportReason;
  note?: string;
}

/** GET /api/features: which sign-in methods this deployment has configured. */
export interface FeaturesResponse {
  google: boolean;
  line: boolean;
  env: string;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
  isAnonymous: boolean;
}
