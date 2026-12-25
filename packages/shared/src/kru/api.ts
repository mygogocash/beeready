import type { KruAnalysis, FocusItem } from './analysis';
import type { CalendarMark } from './calendar';
import type { KruCatalog, KruLessonInfo, KruPartId, KruSetInfo } from './catalog';
import type { LessonDoc } from './lesson';
import type { KruMajorId } from './majors';
import type { PrintLesson } from './print';
import type { PrintSet } from './print-set';
import type { KruAttempt, KruAttemptKind, PassBadge, PracticeHistory } from './practice';
import type { KruProfile } from './profile';
import type { TrialStatus } from './trial';
import type { Question } from '../content';

/** Response and request shapes of /api/kru/*. */

export type SignInProvider = 'email' | 'line' | 'google' | 'phone' | 'apple';

export interface KruMeResponse {
  user: {
    id: string;
    name: string;
    email: string | null;
    /** The contact e-mail typed at checkout, for an account without one: receipt and refunds only, not verified. */
    payEmail?: string | null;
    createdAt: number;
    provider: SignInProvider | null;
    providers?: SignInProvider[];
  };
  trial: TrialStatus;
  passUntil?: number | null;
  /** Plan of the pass that ends last (header pill "รายปี ถึง …"), when paid. */
  passPlan?: 'month' | 'year' | null;
  planSource?: 'pass' | 'promo' | 'trial' | 'expired';
  /** null until register step 1 is saved (a LINE or Google sign-up still fills it in). */
  profile: KruProfile | null;
}

/** One question after it was scored: the learner's choice, the answer and why. */
export interface KruReviewItem {
  questionId: string;
  choice: number | null;
  answerIndex: number;
  explanation: string;
  /** วิธีทำ steps, when the question has them. */
  steps?: string[];
  /** คำนวณ lines, when the question has them. */
  calc?: string[];
  /** แผนภาพ (maths): wide and phone SVG of the approved series diagram. */
  diagram?: { wide: string; phone: string };
  refRule?: string;
  trapNote?: string;
  correct: boolean;
}

export interface KruLessonResponse {
  info: KruLessonInfo;
  doc: LessonDoc;
  /** The ลองทำ questions, without answers. */
  quiz: Question[];
  /** Which version of those questions this is: sent back with the answers, so a changed quiz is never scored. */
  quizRev: string;
  /** Section ids already read. */
  seen: string[];
  understanding: number | null;
}

/** GET /api/kru/lessons: "ความเข้าใจ" for every lesson card. */
export interface KruLessonsResponse {
  understanding: Record<string, number | null>;
}

export interface KruQuizRequest {
  answers: { questionId: string; choice: number | null }[];
  /** The quiz revision the page was built from (KruLessonResponse.quizRev): a new submission needs it. */
  quizRev: string;
  /** One per submission that may be retried: a retry of a scored one gets its stored result. */
  submissionId?: string;
}

export interface KruQuizResponse {
  correct: number;
  total: number;
  pct: number;
  review: KruReviewItem[];
}

export interface KruStartRequest {
  timerOn: boolean;
  minutes?: number | null;
  /** "เริ่มใหม่": the id of the unfinished try to throw away (only that one; a newer one is resumed). */
  discardId?: string | null;
}

export interface KruAttemptState {
  answers: Record<string, number | null>;
  flagged: string[];
  current: number;
  /**
   * When each answer (`a:<questionId>`) and flag (`f:<questionId>`) was last changed, in ms on the
   * device that changed it. Merging two states keeps, per key, the later change (see mergeAttemptStates).
   */
  at?: Record<string, number>;
}

/** An attempt in progress: what the test page needs. */
export interface KruOpenAttemptResponse {
  status: 'open';
  attemptId: string;
  set: KruSetInfo;
  questions: Question[];
  startedAt: number;
  limitSec: number | null;
  /** Epoch ms when the time runs out, or null with no timer. The server's clock. */
  deadline: number | null;
  state: KruAttemptState | null;
  /** This page's number for the attempt: saves send it, and only the newest page's saves count. */
  pageEpoch: number;
  /** The page whose save the state above is (0: none). A device copy from that page or later is newer. */
  savedEpoch: number;
  /** The save number (seq) of that page's last stored save. */
  savedSeq: number;
  resumed: boolean;
  /** The Worker's clock when it answered (ms): the countdown runs on it, not on the device's. */
  serverNow?: number;
}

export interface KruTopicResult {
  topicId: string;
  title: string;
  correct: number;
  total: number;
  pct: number;
}

/** A finished attempt: the results page. The เฉลย stays viewable at any time later. */
export interface KruResultResponse {
  status: 'finished';
  attempt: KruAttempt;
  set: KruSetInfo;
  passPct: number;
  passed: boolean;
  byTopic: KruTopicResult[];
  questions: Question[];
  review: KruReviewItem[];
  /** The ~3 s celebration, only when passed. */
  celebration: { badges: PassBadge[]; pct: number } | null;
}

export type KruAttemptResponse = KruOpenAttemptResponse | KruResultResponse;

/** A saved state of an unfinished attempt: the page that saved it (epoch) and that save's number. */
export interface KruSnapshotRef {
  epoch: number;
  seq: number;
}

export interface KruSaveStateRequest {
  state: KruAttemptState;
  /** The page sending it (its pageEpoch) and this save's number on that page, increasing. */
  epoch: number;
  seq: number;
  /**
   * The saved state the page's answers build on (savedEpoch and savedSeq when it opened, or the
   * snapshot of a 409 snapshot_changed it merged). A newer page takes over only from that state.
   */
  base: KruSnapshotRef;
}

export interface KruSubmitRequest {
  answers: { questionId: string; choice: number | null }[];
  /** The page sending it (its pageEpoch). */
  epoch: number;
  base: KruSnapshotRef;
}

/** The body of a 409 snapshot_changed: the state the page before saved after this page opened. */
export interface KruSnapshotChanged extends KruSnapshotRef {
  error: 'snapshot_changed';
  state: KruAttemptState | null;
}

export interface KruHistoryResponse extends PracticeHistory {
  partId: KruPartId;
  /** The "ชุดใหม่" card (Overall: the whole part, full sets first). */
  nextSet: KruSetInfo | null;
  /** The same card when one subject is picked on the ภาค page: that subject's next new set. */
  nextBySubject: Record<string, KruSetInfo | null>;
  latestFull: KruAttempt | null;
}

export interface KruAnalysisResponse {
  analysis: KruAnalysis;
  /** Weakest topics per part (the ภาค page chips). */
  partFocus: Record<KruPartId, FocusItem[]>;
  /** Latest finished full set per part (the ภาค banner). */
  latestFull: Record<KruPartId, KruAttempt | null>;
  /** true before the first answered question (the first-visit Home). */
  empty: boolean;
}

export interface KruCalendarResponse {
  today: string;
  /** Official, plan and user marks; expand them with expandMarks(). */
  marks: CalendarMark[];
  countdown: { day: string; days: number; note?: string } | null;
  /** false while the official dates are placeholders ("รอประกาศ"). */
  officialConfirmed: boolean;
}

export interface KruMistakeItem {
  questionId: string;
  partId: KruPartId;
  subjectId: string;
  topicId?: string;
  wrongCount: number;
  updatedAt: number;
  /** The question itself, never its answer. The passage and the choices need access (trial or paid). */
  prompt?: string;
  passage?: string;
  choices?: string[];
}

export interface KruMistakesResponse {
  total: number;
  byPart: Record<KruPartId, number>;
  bySubject: Record<string, number>;
  items: KruMistakeItem[];
}

export interface KruStartMistakesRequest {
  /** Redo this one question only (it must be in the learner's list). */
  questionId?: string;
  partId?: KruPartId;
  subjectId?: string;
  limit?: number;
}

export interface KruDailyPlanResponse {
  day: string;
  target: number;
  doneToday: number;
  /** Questions answered today and how many were right, per ภาค (from every practice). */
  today?: Record<string, { done: number; right: number }>;
  completed: boolean;
  streak: number;
  longestStreak: number;
  openAttemptId: string | null;
  questionCount: number;
}

export interface KruSessionItem {
  id: string;
  createdAt: number;
  updatedAt: number;
  ipAddress: string | null;
  userAgent: string | null;
  current: boolean;
}

export interface KruSessionsResponse {
  maxDevices: number;
  sessions: KruSessionItem[];
}

/** The ครูผู้ช่วย part of the learner's data download (GET /api/account/export). No answer key. */
/** What can be saved (บันทึกไว้, L 2026-12-20): a lesson, or a question the learner has answered. */
export type KruSavedKind = 'lesson' | 'question';
/** The most saved items per learner. */
export const MAX_SAVED = 500;

/** GET /api/kru/saved: newest first. Questions carry the answer key: only answered ones can be saved. */
export interface KruSavedResponse {
  lessons: { lessonId: string; title: string; partId: KruPartId; subjectId: string; savedAt: number }[];
  questions: { questionId: string; partId: KruPartId; subjectId: string; savedAt: number; question: Question; review: KruReviewItem }[];
}

/** PUT /api/kru/saved body. A question needs its subjectId (its part follows); lessons need only the id. */
export interface KruSaveRequest {
  kind: KruSavedKind;
  id: string;
  saved: boolean;
  partId?: string;
  subjectId?: string;
}

export interface KruDataExport {
  profile: import('./profile').KruProfile | null;
  /** When the learner joined (first profile save), ISO 8601. */
  enrolledAt: string | null;
  calendar: import('./calendar').CalendarMark[];
  reading: { lessonId: string; seen: string[]; updatedAt: string | null }[];
  mistakes?: { questionId: string; partId: string; subjectId: string; wrongCount: number; updatedAt: string }[];
  /** บันทึกไว้: lessons and questions the learner saved. */
  saved?: { kind: KruSavedKind; id: string; partId: string; subjectId: string; savedAt: string }[];
  attempts: {
    id: string;
    kind: KruAttemptKind;
    refId: string;
    startedAt: string | null;
    finishedAt: string | null;
    total: number;
    correct: number;
    answered: number;
    pct: number | null;
    limitSec: number | null;
    usedSec: number;
    answers: { questionId: string; choice: number | null; correct: boolean }[];
    inProgress: { answers: Record<string, number | null>; flagged: string[] } | null;
  }[];
}

/**
 * GET /api/kru/lessons/:id/print and GET /api/kru/print/all: the lesson(s) with the quiz answers,
 * for the printable A4 pages (เฉลย pages need them). One lesson: anyone with access. The whole
 * set: paid plans only (403 paid_only otherwise).
 */
export interface KruPrintResponse {
  lessons: PrintLesson[];
  /** For the footer: "ใช้ส่วนตัวสำหรับ <name>". */
  userName: string;
}

/**
 * GET /api/kru/sets/:id/print: a set's questions for the printed question paper and answer sheet.
 * Paid plans only (403 paid_only otherwise). Never the answers: เฉลย stays behind a submitted try.
 */
export interface KruSetPrintResponse {
  set: PrintSet;
  /** For the footer: "ใช้ส่วนตัวสำหรับ <name>". */
  userName: string;
}

/** GET /api/kru/catalog: catalog merged with live R2 sets/tracks/lessons when available. */
export interface KruCatalogResponse {
  catalog: KruCatalog;
  source: 'r2' | 'bundled';
  version?: string;
  updatedAt?: string;
  totalQuestions?: number;
  flashcardCount?: number;
  lessonCount?: number;
}

export interface KruFlashcard {
  id: string;
  subjectId: string;
  topicId?: string;
  majorId?: KruMajorId;
  front: string;
  back: string;
  refRule?: string;
  trapNote?: string;
  difficulty?: 1 | 2 | 3 | 4 | 5;
  tags?: string[];
}

/** GET /api/kru/flashcards: active-recall flashcards served from R2. */
export interface KruFlashcardsResponse {
  source: 'r2' | 'bundled';
  version?: string;
  updatedAt?: string;
  total: number;
  cards: KruFlashcard[];
}
