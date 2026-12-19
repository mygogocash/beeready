import type { Profile } from './progress';
import type { Readiness, TopicStat } from './readiness';
import type { SubjectScore, TopicScore } from './scoring';
import type { StreakInfo } from './streak';
import type { UnitProgress } from './path';

/**
 * The learner's own account: download their data and delete everything (PDPA rights of access and
 * erasure). Endpoints:
 * - GET  /api/account/export: the learner's data as one JSON file (DataExport), rate-limited;
 * - POST /api/account/delete with `{ "confirm": "ลบ" }`: deletes the account and all its data,
 *   then clears the session cookies.
 */

/** The word the learner types to confirm, and the server checks. */
export const DELETE_CONFIRM_WORD = 'ลบ';

/** A deletion's request ID: made by the app once per deletion and sent again on a retry. */
export const DELETE_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * POST /api/account/delete. Errors: 400 `confirm_required` (no typed word) or `invalid_request`
 * (no userId or a bad requestId), 401 (no session, and no deletion with this requestId), 409
 * `account_changed` (the session's user is not `userId`, say another tab signed in meanwhile).
 */
export interface DeleteAccountRequest {
  /** The word the learner typed (DELETE_CONFIRM_WORD). */
  confirm: string;
  /** The account the learner confirmed: the server deletes only if the session is this user. */
  userId: string;
  /**
   * Random, one per deletion (DELETE_REQUEST_ID_PATTERN). A retry with the same ID after the first
   * request went through (its response was lost) gets that deletion's outcome, not a 401.
   */
  requestId: string;
}

/**
 * The answer of POST /api/account/delete, and of GET /api/account/deletion?requestId= (whether a
 * deletion whose answer was lost went through; 404 if not).
 */
export interface DeleteAccountResponse {
  ok: true;
  /**
   * False when the progress store could not be erased right away (or a retry cannot tell). The
   * account is gone either way: the store's ID stays queued and the hourly purge-queue job erases
   * it, usually within the hour.
   */
  progressErased: boolean;
}

export const DATA_EXPORT_FORMAT = 'beeready-data-export';

/**
 * GET /api/account/export. Everything BeeReady keeps about one learner, and nothing more:
 * - no session tokens, OAuth tokens or secrets;
 * - no answer key: each answer is the learner's choice and whether it was right, which the learner
 *   already saw (practice feedback, or the review after a mock exam). No `answerIndex` and no
 *   explanation text.
 * Times are ISO 8601 (UTC) strings, except inside `profile`, which is stored as the app sent it.
 */
export interface DataExport {
  format: typeof DATA_EXPORT_FORMAT;
  version: 1;
  exportedAt: string;
  /** What the file is, in Thai, for the learner who opens it. */
  about: string;
  account: ExportedAccount;
  profile: Profile | null;
  stats: ExportedStats;
  /** Every finished set, oldest first. Answer detail is kept for the latest 1,000 sets only. */
  attempts: ExportedAttempt[];
  /** Question reports the learner sent (kept 180 days). */
  reports: ExportedReport[];
  /**
   * Questions whose answer the learner has been shown, oldest first: checked in practice, or in the
   * review of a submitted mock exam or placement. The AI tutor explains only these. Question IDs and
   * times only, never the answer.
   */
  revealed: ExportedRevealed[];
  /** The weekly league: the name on the board and the ranked XP. */
  ranking: ExportedRanking;
  /** The ครูผู้ช่วย app's data (profile, notebook, calendar, reading, practice), or null if never used. */
  kru: import('./kru/api').KruDataExport | null;
}

export interface ExportedAccount {
  id: string;
  name: string;
  /** Null for a guest (guests have a generated placeholder address, not a real one). */
  email: string | null;
  isGuest: boolean;
  image: string | null;
  createdAt: string;
  updatedAt: string;
  /** Sign-in methods linked to the account (e.g. Google), without any token. */
  signInMethods: { provider: string; accountId: string; createdAt: string }[];
  /** Passes the learner bought (no card data is kept here; Stripe holds the payment record). */
  passes: { plan: string; amountThb: number; purchasedAt: string; expiresAt: string }[];
  /** Launch promo or trial claim, with the link source tag (`ref`) it came from. */
  promo: { kind: string; ref: string | null; claimedAt: string; expiresAt: string } | null;
  /** PromptPay orders (QR + slip check): plan, amount, status, when. */
  promptpayOrders?: { plan: string; amountThb: number; status: string; createdAt: string; paidAt: string | null }[];
  /** Signed-in devices, without the session token. */
  sessions: {
    createdAt: string;
    updatedAt: string;
    expiresAt: string;
    ipAddress: string | null;
    userAgent: string | null;
    /** The session this file was downloaded with. */
    current: boolean;
  }[];
}

export interface ExportedStats {
  xp: number;
  streak: StreakInfo;
  totals: { questions: number; correct: number; seconds: number; attempts: number; mocks: number };
  readiness: Readiness | null;
  units: UnitProgress[];
  topics: TopicStat[];
  /** One row per day with practice (Bangkok days). */
  days: { day: string; questions: number; correct: number; xp: number; seconds: number }[];
}

export interface ExportedAttempt {
  id: string;
  kind: string;
  examId: string;
  setId: string;
  startedAt: string;
  finishedAt: string;
  day: string;
  durationSec: number;
  total: number;
  correct: number;
  pct: number;
  xp: number;
  bySubject: SubjectScore[];
  byTopic: TopicScore[];
  /**
   * `correct` only for server-scored sets (SERVER_SCORED_KINDS: mock exams and placement), whose
   * review the learner gets after the set; null for lessons and drills, whose answers are checked
   * one by one through /api/check. The attempt's `correct` total is always there.
   */
  answers: { questionId: string; choice: number | null; correct: boolean | null; timeMs: number }[];
}

export interface ExportedRevealed {
  questionId: string;
  revealedAt: string;
}

export interface ExportedRanking {
  /** The name chosen for the weekly board; null shows the generated nickname. */
  displayName: string | null;
  /** The generated nickname. */
  nickname: string | null;
  /** Ranked XP per Bangkok day (within the daily cap), recent days only. */
  days: { day: string; xp: number }[];
  /** Sets charged against the daily cap, with the ranked XP each earned. */
  attempts: { id: string; day: string; kind: string; setId: string; xp: number }[];
  /** Mock exams already taken: only a first attempt earns ranked XP. */
  mocksTaken: string[];
  /** Ranked XP not on a board yet (sent shortly), by league week. */
  pending: { week: string; xp: number }[];
}

export interface ExportedReport {
  id: string;
  questionId: string;
  reason: string;
  note: string | null;
  createdAt: string;
}
