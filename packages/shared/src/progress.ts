import type { PosthogConfig } from './analytics';
import type { Readiness, TopicStat } from './readiness';
import type { AnswerReveal } from './content';
import type { TutorKind } from './tutor';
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
  /** The name chosen for the weekly board (tab อันดับ), or null to use `nickname`. */
  displayName: string | null;
  /** The generated board name, such as "ผึ้งขยัน 1234" (nicknameFor). */
  nickname: string;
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

/** 'ai-tutor': a problem with the AI tutor's text for the question (the "รายงาน" link under it). */
export const REPORT_REASONS = ['wrong-answer', 'unclear', 'typo', 'other', 'ai-tutor'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export interface ReportRequest {
  questionId: string;
  reason: ReportReason;
  note?: string;
  /** With reason 'ai-tutor': which tutor text was reported. */
  tutorKind?: TutorKind;
}

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
}

/** GET /api/features: which sign-in methods and optional features this deployment has configured. */
export interface FeaturesResponse {
  google: boolean;
  line: boolean;
  /** Phone SMS OTP via Firebase Auth: on when FIREBASE_API_KEY, FIREBASE_AUTH_DOMAIN, FIREBASE_PROJECT_ID are set. */
  phone: boolean;
  /** Native iOS or web Sign in with Apple available. */
  apple: boolean;
  /** Web & Android browser OAuth Sign in with Apple available (Services ID + key configured). */
  appleWeb?: boolean;
  /** Public Firebase web config for client-side Phone Auth; null when unconfigured. */
  firebase: FirebaseWebConfig | null;
  /** The AI tutor buttons: on when the Worker has its ANTHROPIC_API_KEY secret. */
  tutor: boolean;
  emailVerification?: boolean;
  env: string;
  /** How many devices one account may use at once (admin setting). */
  maxDevices?: number;
  /** PostHog for this environment; null when no project key is configured (local, CI). */
  posthog: PosthogConfig | null;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
  isAnonymous: boolean;
}
