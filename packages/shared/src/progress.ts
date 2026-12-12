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
  /** Unit ID for lessons, mock ID for mock exams, "placement" or "drill". */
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
  updatedAt: number;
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
 * GET /api/check?q=<questionId>&c=<choice>: practice-mode feedback for one answer. Only practice
 * questions (the subject packs) can be checked; mock questions are revealed only after submit.
 */
export interface CheckResponse extends AnswerReveal {
  questionId: string;
  choice: number;
  correct: boolean;
}

export const REPORT_REASONS = ['wrong-answer', 'unclear', 'typo', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const QUESTION_REPORT_REVISIONS_PER_MS = 1000;

export interface ReportRequest {
  questionId: string;
  /** Version shown in the lesson. Optional for clients published before the inbox. */
  packVersion?: number;
  reason: ReportReason;
  note?: string;
}

/** Private app-to-admin queue message. */
export interface QuestionReportMessage {
  questionId: string;
  packVersion: number;
  reason: ReportReason;
  note: string | null;
  reportedAt: string;
  reporterHash: string;
  /** Monotonic per reporter. Absent on messages queued by older producers. */
  submissionRevision?: number;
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
