/**
 * UserProgress: one SQLite-backed Durable Object per Better Auth user ID.
 *
 * Holds the user's profile (onboarding answers), every finished set (lesson, drill, placement, mock
 * exam, review) with its answers, and derived tables for streaks, topic stats, unit progress and
 * the mistake-review queue. A finished set is saved with one RPC and one transaction (answers are
 * stored as JSON on the attempt row), so a 30-question mock exam is one write, not thirty.
 *
 * D1 only holds Better Auth data. Moving a guest's progress to a Google account goes through
 * exportData() on the guest's object and importData() on the new user's object (see auth.ts).
 */
import {
  type AttemptKind,
  type AttemptSummary,
  type DataExport,
  type ExportedAttempt,
  type Profile,
  type ProgressSummary,
  RECENT_ATTEMPT_IDS,
  REVIEW_SESSION_MAX,
  type RecordAttemptResponse,
  type ReviewScheduleItem,
  type ReviewQueueResponse,
  type ReviewSchedule,
  type ReviewSummary,
  type ScoredAnswer,
  type SubjectScore,
  type TopicScore,
  type UnitProgress,
  SERVER_SCORED_KINDS,
  bangkokDay,
  addDays,
  computeReadiness,
  computeStreak,
  nextReview,
  placementUnlocks,
  starsFor,
  unitState,
} from '@beeready/shared';
import { DurableObject } from 'cloudflare:workers';

import { getExam, isKnownQuestion, isPracticeQuestion, mockPrint } from './content';
import type { Env } from './env';

/** A set scored by the Worker, ready to store. */
export interface ScoredAttempt {
  id: string;
  kind: AttemptKind;
  examId: string;
  setId: string;
  startedAt: number;
  finishedAt: number;
  day: string;
  durationSec: number;
  total: number;
  correct: number;
  pct: number;
  xp: number;
  bySubject: SubjectScore[];
  byTopic: TopicScore[];
  answers: ScoredAnswer[];
}

type AttemptRow = {
  id: string;
  kind: string;
  exam_id: string;
  set_id: string;
  started_at: number;
  finished_at: number;
  day: string;
  duration_sec: number;
  total: number;
  correct: number;
  pct: number;
  xp: number;
  by_subject: string;
  by_topic: string;
  answers: string;
};

/**
 * One question of the mistake-review queue: its ID and schedule only, never the answer.
 * Learned questions keep their row (learned = 1), so a later mistake brings them back and a mock
 * question stays checkable for the user it was revealed to.
 */
type ReviewRow = {
  question_id: string;
  /** Correct reviews in a row since the last mistake. */
  step: number;
  /** Bangkok day key from which it is due. */
  due_day: string;
  learned: number;
  /** finishedAt of the attempt that last changed the row: older attempts (sent late) never undo a newer one. */
  last_at: number;
  /**
   * For a mock question, the print (mockPrint) of the revealed version. The schedule can change
   * independently during replay or import. Null for practice and for a mock row with only
   * unversioned history. A pack update that changes a mock question under the same ID leaves the
   * row out (see inQueue) until the new version is revealed and queued.
   */
  print: string | null;
};

/**
 * Whether a queued row counts: a practice question still in the packs, or a mock question whose
 * revealed version is the one the packs hold now. Other rows stay stored but are left out of the
 * counts and sessions, cannot be checked (GET /api/check) and cannot be in a review set.
 */
function inQueue(row: ReviewRow): boolean {
  const print = mockPrint(row.question_id);
  return print === undefined ? isPracticeQuestion(row.question_id) : row.print === print;
}

type ReportRow = {
  id: string;
  question_id: string;
  reason: string;
  note: string | null;
  created_at: number;
};

/** Everything a user's object holds, for moving a guest's progress to a new account. */
export interface ProgressDump {
  version: 1;
  profile: Profile | null;
  attempts: AttemptRow[];
  reports: ReportRow[];
  /** The mistake-review queue (schema v3). Missing in dumps made before it existed. */
  review?: ReviewRow[];
}

/**
 * Schema versions: 1 = first release; 2 = running totals (no full scan of attempts per summary);
 * 3 = the mistake-review queue, backfilled from the wrong answers of earlier attempts.
 * Migrations run in ensureSchema().
 */
const SCHEMA_VERSION = 3;

/** Streaks are computed from the active days in this window (current streaks up to ~3 years are exact). */
const STREAK_WINDOW_DAYS = 1000;
/** Per-question answer detail is kept for the latest attempts only; older ones keep their aggregates. */
const ANSWER_DETAIL_KEEP = 1000;
const ANSWER_DETAIL_TRIM_EVERY = 100;
/** Question reports: one per user and question, a daily cap, bounded retention and count. */
export const REPORTS_PER_DAY = 20;
const REPORT_RETENTION_MS = 180 * 86_400_000;
const MAX_REPORTS = 200;
const DAY_MS = 86_400_000;

export type ReportOutcome = 'created' | 'updated' | 'limited';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS attempts (
     id TEXT PRIMARY KEY, kind TEXT NOT NULL, exam_id TEXT NOT NULL, set_id TEXT NOT NULL,
     started_at INTEGER NOT NULL, finished_at INTEGER NOT NULL, day TEXT NOT NULL,
     duration_sec INTEGER NOT NULL, total INTEGER NOT NULL, correct INTEGER NOT NULL,
     pct INTEGER NOT NULL, xp INTEGER NOT NULL,
     by_subject TEXT NOT NULL, by_topic TEXT NOT NULL, answers TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS attempts_kind_finished ON attempts (kind, finished_at)`,
  `CREATE TABLE IF NOT EXISTS topic_stats (
     topic_id TEXT PRIMARY KEY, subject_id TEXT NOT NULL,
     attempts INTEGER NOT NULL, correct INTEGER NOT NULL, last_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS days (
     day TEXT PRIMARY KEY, questions INTEGER NOT NULL, correct INTEGER NOT NULL,
     xp INTEGER NOT NULL, seconds INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS units (
     unit_id TEXT PRIMARY KEY, best_pct INTEGER NOT NULL, stars INTEGER NOT NULL, attempts INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS reports (
     id TEXT PRIMARY KEY, question_id TEXT NOT NULL, reason TEXT NOT NULL, note TEXT, created_at INTEGER NOT NULL)`,
  // v2: running totals, updated in the same transaction as each attempt.
  `CREATE TABLE IF NOT EXISTS totals (
     id INTEGER PRIMARY KEY CHECK (id = 1), xp INTEGER NOT NULL, questions INTEGER NOT NULL,
     correct INTEGER NOT NULL, seconds INTEGER NOT NULL, attempts INTEGER NOT NULL, mocks INTEGER NOT NULL,
     longest_streak INTEGER NOT NULL)`,
  // v3: the mistake-review queue (question IDs and schedules only, never answers).
  `CREATE TABLE IF NOT EXISTS review (
     question_id TEXT PRIMARY KEY, step INTEGER NOT NULL, due_day TEXT NOT NULL,
     learned INTEGER NOT NULL, last_at INTEGER NOT NULL, print TEXT)`,
  `CREATE INDEX IF NOT EXISTS review_due ON review (learned, due_day)`,
];

type TotalsRow = {
  xp: number;
  questions: number;
  correct: number;
  seconds: number;
  attempts: number;
  mocks: number;
  longest_streak: number;
};

/** The error message of every call to a deleted user's object (see eraseDeleted). */
export const USER_DELETED = 'user_deleted';

/** True for the error a call to a deleted user's object rejects with (RPC keeps only the message). */
export function isUserDeleted(e: unknown): boolean {
  return e instanceof Error && e.message === USER_DELETED;
}

const TOMBSTONE_TABLE = 'tombstone';

export class UserProgress extends DurableObject<Env> {
  /** False until the tables exist. erase() drops every table, so it resets this. */
  private schemaReady = false;
  /** True once eraseDeleted() ran: the user is gone and this object only holds its tombstone. */
  private deleted: boolean;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.deleted =
      ctx.storage.sql.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, TOMBSTONE_TABLE).toArray().length > 0;
    if (!this.deleted) this.ensureSchema();
  }

  /**
   * SQL storage, with the tables recreated first if erase() dropped them in this instance. Throws
   * USER_DELETED for a deleted user's object, so no method can read or write learner data there.
   */
  private get sql(): SqlStorage {
    this.ensureSchema();
    return this.ctx.storage.sql;
  }

  private ensureSchema() {
    if (this.deleted) throw new Error(USER_DELETED);
    if (this.schemaReady) return;
    const sql = this.ctx.storage.sql;
    this.ctx.storage.transactionSync(() => {
      for (const stmt of SCHEMA) sql.exec(stmt);
      const row = sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema_version'`).toArray()[0];
      const version = row ? Number(row.value) : SCHEMA_VERSION;
      if (version < 2) {
        // v1 → v2: build the running totals from the attempts once.
        const t = sql
          .exec<Omit<TotalsRow, 'longest_streak'>>(
            `SELECT COALESCE(SUM(xp), 0) AS xp, COALESCE(SUM(total), 0) AS questions, COALESCE(SUM(correct), 0) AS correct,
               COALESCE(SUM(duration_sec), 0) AS seconds, COUNT(*) AS attempts,
               COALESCE(SUM(CASE WHEN kind = 'mock' THEN 1 ELSE 0 END), 0) AS mocks FROM attempts`,
          )
          .one();
        const days = sql.exec<{ day: string }>(`SELECT day FROM days ORDER BY day`).toArray().map((d) => d.day);
        const longest = days.length ? computeStreak(days, days[days.length - 1]!).longest : 0;
        sql.exec(
          `INSERT INTO totals (id, xp, questions, correct, seconds, attempts, mocks, longest_streak)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
          t.xp,
          t.questions,
          t.correct,
          t.seconds,
          t.attempts,
          t.mocks,
          longest,
        );
      }
      if (version < 3) {
        // v2 → v3: fill the review queue from the wrong answers of earlier attempts, in the order
        // they were finished, with the same rules as new attempts. Attempts older than the latest
        // 1,000 have no per-question detail left (ANSWER_DETAIL_KEEP), so they add nothing. Mock
        // mistakes are stored without a print (which version they revealed is not known), so they
        // are not reviewed or checkable until a new mock queues them.
        const rows = sql
          .exec<Pick<AttemptRow, 'kind' | 'day' | 'finished_at' | 'answers'>>(
            `SELECT kind, day, finished_at, answers FROM attempts WHERE answers != '[]' ORDER BY finished_at, id`,
          )
          .toArray();
        for (const r of rows) this.applyToReview(r.kind as AttemptKind, r.day, r.finished_at, parseAnswers(r.answers), true);
      }
      sql.exec(
        `INSERT INTO totals (id, xp, questions, correct, seconds, attempts, mocks, longest_streak)
         VALUES (1, 0, 0, 0, 0, 0, 0, 0) ON CONFLICT (id) DO NOTHING`,
      );
      sql.exec(
        `INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        String(SCHEMA_VERSION),
      );
    });
    this.schemaReady = true;
  }

  // ---- RPC methods -------------------------------------------------------------------------------

  /**
   * Reads only (no user ID is written). After an account is deleted, another device's 5-minute
   * session cookie cache can still reach this object: it answers USER_DELETED (401).
   */
  getSummary(userId: string, nowMs: number = Date.now()): ProgressSummary {
    return this.summary(userId, nowMs);
  }

  saveProfile(userId: string, profile: Profile, nowMs: number = Date.now()): ProgressSummary {
    this.setUser(userId);
    const prev = this.getMeta<Profile>('profile');
    // Unlocks and the placement score belong to the server: they come only from placement attempts
    // scored here (applyPlacement), never from the client's profile.
    this.setMeta('profile', {
      ...profile,
      unlocked: prev?.unlocked ?? {},
      placementPct: prev?.placementPct ?? null,
      updatedAt: nowMs,
    });
    return this.summary(userId, nowMs);
  }

  recordAttempt(
    userId: string,
    attempt: ScoredAttempt,
    nowMs: number = Date.now(),
  ): RecordAttemptResponse | { error: 'unit_locked' | 'not_in_review' } {
    this.setUser(userId);
    const existing = this.sql.exec<AttemptRow>(`SELECT * FROM attempts WHERE id = ?`, attempt.id).toArray()[0];
    if (existing) return { attempt: toSummary(existing), summary: this.summary(userId, nowMs), duplicate: true };
    // Progression: a lesson only counts for a unit that is open on the user's path (done, skipped
    // by placement, or the current one).
    if (attempt.kind === 'lesson') {
      const state = this.lessonState(attempt.examId, attempt.setId);
      if (state === undefined || state === 'locked') return { error: 'unit_locked' };
    }
    // A review may hold practice questions, and mock questions only once the user's queue has them
    // (a submitted mock revealed them). Otherwise its score would tell whether a guess at a hidden
    // mock answer was right.
    if (attempt.kind === 'review' && attempt.answers.some((a) => !isPracticeQuestion(a.questionId) && !this.hasReviewed(a.questionId))) {
      return { error: 'not_in_review' };
    }

    const row: AttemptRow = {
      id: attempt.id,
      kind: attempt.kind,
      exam_id: attempt.examId,
      set_id: attempt.setId,
      started_at: attempt.startedAt,
      finished_at: attempt.finishedAt,
      day: attempt.day,
      duration_sec: attempt.durationSec,
      total: attempt.total,
      correct: attempt.correct,
      pct: attempt.pct,
      xp: attempt.xp,
      by_subject: JSON.stringify(attempt.bySubject),
      by_topic: JSON.stringify(attempt.byTopic),
      answers: JSON.stringify(attempt.answers.map((a) => [a.questionId, a.choice, a.correct ? 1 : 0, a.timeMs])),
    };
    this.ctx.storage.transactionSync(() => {
      this.insertAttempt(row);
      this.applyToDerived(row);
      if (attempt.kind === 'placement') this.applyPlacement(attempt, nowMs);
      // Mock exams and placement too: the response to this request reveals their answers, so their
      // mistakes can be reviewed (and checked) from now on.
      this.applyToReview(
        attempt.kind,
        attempt.day,
        attempt.finishedAt,
        attempt.answers.map((a) => ({ questionId: a.questionId, correct: a.correct })),
      );
    });
    return { attempt: toSummary(row), summary: this.summary(userId, nowMs), duplicate: false };
  }

  /**
   * The review queue: counts and today's due questions, oldest due first, at most
   * REVIEW_SESSION_MAX (GET /api/review). With `ids`, the items are those questions' schedules
   * (the ones in the queue, in any state) instead.
   */
  getReview(userId: string, nowMs: number = Date.now(), ids?: readonly string[]): ReviewQueueResponse {
    this.setUser(userId);
    const today = bangkokDay(nowMs);
    const { summary, due } = this.readReview(today);
    const session = due.slice(0, REVIEW_SESSION_MAX);
    const rows = ids
      ? ids.flatMap((id) => {
          const row = this.reviewRow(id);
          return row && inQueue(row) ? [row] : [];
        })
      : session;
    const items: ReviewScheduleItem[] = rows.map((r) => ({
      questionId: r.question_id,
      step: r.step,
      dueDay: r.due_day,
      learned: !!r.learned,
    }));
    return { ...summary, today, questionIds: session.map((r) => r.question_id), items };
  }

  /** True when the queue holds this question as it is now: a mock question its user may check. */
  hasReviewed(questionId: string): boolean {
    const row = this.reviewRow(questionId);
    return !!row && inQueue(row);
  }

  /**
   * Stores a question report: one per question per user (a new report replaces the reason and note),
   * at most REPORTS_PER_DAY new ones per 24 hours, kept 180 days and at most MAX_REPORTS.
   */
  addReport(report: { id: string; questionId: string; reason: string; note: string | null; createdAt: number }): ReportOutcome {
    return this.ctx.storage.transactionSync((): ReportOutcome => {
      this.sql.exec(`DELETE FROM reports WHERE created_at < ?`, report.createdAt - REPORT_RETENTION_MS);
      const existing = this.sql
        .exec<{ id: string }>(`SELECT id FROM reports WHERE question_id = ?`, report.questionId)
        .toArray()[0];
      if (existing) {
        this.sql.exec(
          `UPDATE reports SET reason = ?, note = ?, created_at = ? WHERE id = ?`,
          report.reason,
          report.note,
          report.createdAt,
          existing.id,
        );
        return 'updated';
      }
      const recent = this.sql
        .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM reports WHERE created_at >= ?`, report.createdAt - DAY_MS)
        .one().n;
      if (recent >= REPORTS_PER_DAY) return 'limited';
      this.insertReport(report.id, report.questionId, report.reason, report.note, report.createdAt);
      return 'created';
    });
  }

  /** For the scale benchmark in the tests: the rows one summary reads. */
  summaryCost(userId: string, nowMs: number = Date.now()): { rowsRead: number } {
    const stats = { rowsRead: 0 };
    this.summary(userId, nowMs, stats);
    return stats;
  }

  exportData(): ProgressDump {
    // A guest deleted meanwhile (say by the clean-up) has nothing left to move.
    if (this.deleted) return { version: 1, profile: null, attempts: [], reports: [], review: [] };
    return {
      version: 1,
      profile: this.getMeta<Profile>('profile'),
      attempts: this.sql.exec<AttemptRow>(`SELECT * FROM attempts ORDER BY finished_at`).toArray(),
      reports: this.sql.exec<ReportRow>(`SELECT * FROM reports`).toArray(),
      review: this.sql.exec<ReviewRow>(`SELECT * FROM review`).toArray(),
    };
  }

  /**
   * The learner's own data for GET /api/account/export: profile, stats, every attempt with the
   * learner's answers, their question reports and their review queue. Answers are the learner's
   * choice, plus whether it was right for mock exams and placement (shown in their review after the
   * set), never the answer key; a review row leaves out its print (mockPrint hashes the answer).
   * Reads only.
   */
  exportForLearner(nowMs: number = Date.now()): Pick<DataExport, 'profile' | 'stats' | 'attempts' | 'reports' | 'review'> {
    const summary = this.summary('', nowMs);
    return {
      profile: summary.profile,
      stats: {
        xp: summary.xp,
        streak: summary.streak,
        totals: summary.totals,
        readiness: summary.readiness,
        units: Object.values(summary.units),
        topics: summary.topics,
        days: this.sql
          .exec<{ day: string; questions: number; correct: number; xp: number; seconds: number }>(
            `SELECT day, questions, correct, xp, seconds FROM days ORDER BY day`,
          )
          .toArray()
          .map((d) => ({ day: d.day, questions: d.questions, correct: d.correct, xp: d.xp, seconds: d.seconds })),
      },
      attempts: this.sql.exec<AttemptRow>(`SELECT * FROM attempts ORDER BY finished_at, id`).toArray().map(toExportedAttempt),
      reports: this.sql
        .exec<ReportRow>(`SELECT * FROM reports ORDER BY created_at, id`)
        .toArray()
        .map((r) => ({ id: r.id, questionId: r.question_id, reason: r.reason, note: r.note, createdAt: iso(r.created_at) })),
      review: this.sql
        .exec<ReviewRow>(`SELECT * FROM review ORDER BY due_day, question_id`)
        .toArray()
        .map((r) => ({ questionId: r.question_id, step: r.step, dueDay: r.due_day, learned: !!r.learned, lastAt: iso(r.last_at) })),
    };
  }

  /** Merges another user's data into this one (guest → signed-in account). Safe to repeat. */
  importData(dump: ProgressDump, nowMs: number = Date.now()): { attemptsAdded: number } {
    let added = 0;
    this.ctx.storage.transactionSync(() => {
      const mine = this.getMeta<Profile>('profile');
      if (dump.profile) {
        if (!mine) {
          this.setMeta('profile', { ...dump.profile, updatedAt: nowMs });
        } else {
          const unlocked = { ...mine.unlocked };
          for (const [k, v] of Object.entries(dump.profile.unlocked ?? {})) unlocked[k] = Math.max(unlocked[k] ?? 0, v);
          this.setMeta('profile', {
            ...mine,
            examDate: mine.examDate ?? dump.profile.examDate,
            placementPct: mine.placementPct ?? dump.profile.placementPct,
            unlocked,
            updatedAt: nowMs,
          });
        }
      }
      for (const row of dump.attempts) {
        if (this.insertAttempt(row)) {
          this.applyToDerived(row, { streak: false });
          added += 1;
        }
      }
      if (added > 0) {
        // The longest streak once for the whole import, not once per imported attempt.
        const days = this.sql.exec<{ day: string }>(`SELECT day FROM days ORDER BY day`).toArray().map((d) => d.day);
        const longest = days.length ? computeStreak(days, days[days.length - 1]!).longest : 0;
        this.sql.exec(`UPDATE totals SET longest_streak = max(longest_streak, ?) WHERE id = 1`, longest);
      }
      for (const r of dump.reports) this.insertReport(r.id, r.question_id, r.reason, r.note, r.created_at);
      // Import the latest schedule and keep proof of the current mock version from either account.
      // The dump already includes the schedule changes from its attempts.
      for (const r of dump.review ?? []) {
        if (!isKnownQuestion(r.question_id)) continue;
        const mine = this.reviewRow(r.question_id);
        const schedule = mine && mine.last_at >= r.last_at ? mine : r;
        const currentPrint = mockPrint(r.question_id);
        const print = currentPrint && (mine?.print === currentPrint || r.print === currentPrint)
          ? currentPrint
          : (schedule.print ?? null);
        if (schedule === mine && print === mine.print) continue;
        this.sql.exec(
          `INSERT INTO review (question_id, step, due_day, learned, last_at, print) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (question_id) DO UPDATE SET step = excluded.step, due_day = excluded.due_day,
             learned = excluded.learned, last_at = excluded.last_at, print = excluded.print`,
          r.question_id,
          schedule.step,
          schedule.due_day,
          schedule.learned ? 1 : 0,
          schedule.last_at,
          print,
        );
      }
    });
    return { attemptsAdded: added };
  }

  /** Erases everything but keeps the user ("reset progress"): the tables come back empty. */
  async erase(): Promise<void> {
    if (this.deleted) throw new Error(USER_DELETED);
    await this.ctx.storage.deleteAll();
    // deleteAll() also drops the SQL tables, but this instance stays alive: recreate them on the
    // next call.
    this.schemaReady = false;
  }

  /**
   * Erases everything of a user who no longer exists (account deletion, the guest clean-up, a
   * guest moved to an account) and leaves a tombstone: one table with the deletion time. From then
   * on every method throws USER_DELETED (the Worker answers 401), so a request admitted before the
   * deletion, which reaches this object after it, cannot bring the data back. Safe to repeat. If
   * it stops between the two steps, the purge queue calls it again (the queue row is removed only
   * after this returns).
   *
   * The tombstone is not part of SCHEMA: live objects never have it, so no schema version bump.
   */
  async eraseDeleted(nowMs: number = Date.now()): Promise<void> {
    if (this.deleted) return;
    await this.ctx.storage.deleteAll();
    this.schemaReady = false;
    const sql = this.ctx.storage.sql;
    this.ctx.storage.transactionSync(() => {
      sql.exec(`CREATE TABLE ${TOMBSTONE_TABLE} (deleted_at INTEGER NOT NULL)`);
      sql.exec(`INSERT INTO ${TOMBSTONE_TABLE} (deleted_at) VALUES (?)`, nowMs);
    });
    this.deleted = true;
  }

  // ---- internals ---------------------------------------------------------------------------------

  private reviewRow(questionId: string): ReviewRow | undefined {
    return this.sql.exec<ReviewRow>(`SELECT * FROM review WHERE question_id = ?`, questionId).toArray()[0];
  }

  /**
   * Applies one finished set's answers to the review queue (see nextReview in @beeready/shared):
   * mistakes (unanswered included) queue the question or reset it; in a review, a correct answer
   * to a due question moves it on. Older answers and replays at the row's timestamp are skipped.
   * A live set was scored and revealed with the current packs. A replay (the v3 backfill) keeps
   * any existing print because stored attempts carry no version, including attempts saved during
   * a rollback. A row created by replay has no print of its own.
   * Uses `this.ctx.storage.sql` directly: it also runs inside ensureSchema() (the v3 backfill).
   */
  private applyToReview(
    kind: AttemptKind,
    day: string,
    finishedAt: number,
    answers: readonly { questionId: string; correct: boolean }[],
    replayed = false,
  ) {
    const sql = this.ctx.storage.sql;
    for (const a of answers) {
      const row = sql.exec<ReviewRow>(`SELECT * FROM review WHERE question_id = ?`, a.questionId).toArray()[0];
      if (row && (finishedAt < row.last_at || (replayed && finishedAt === row.last_at))) continue;
      const prev: ReviewSchedule | null = row ? { step: row.step, dueDay: row.due_day, learned: !!row.learned } : null;
      const next = nextReview(prev, a.correct, day, kind === 'review');
      if (!next || next === prev) continue;
      sql.exec(
        `INSERT INTO review (question_id, step, due_day, learned, last_at, print) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (question_id) DO UPDATE SET step = excluded.step, due_day = excluded.due_day,
           learned = excluded.learned, last_at = excluded.last_at, print = excluded.print`,
        a.questionId,
        next.step,
        next.dueDay,
        next.learned ? 1 : 0,
        finishedAt,
        replayed ? (row?.print ?? null) : (mockPrint(a.questionId) ?? null),
      );
    }
  }

  /**
   * The queue's counts and its due rows (oldest due first). Reads one row per queued question, so it
   * is bounded by the question bank, not by the history. Questions no longer in the packs (removed
   * by a content update), and mock questions changed since they were revealed, are left out (inQueue).
   */
  private readReview(today: string, stats?: { rowsRead: number }): { summary: ReviewSummary; due: ReviewRow[] } {
    const cursor = this.sql.exec<ReviewRow>(`SELECT * FROM review ORDER BY due_day, last_at, question_id`);
    const rows = cursor.toArray().filter(inQueue);
    if (stats) stats.rowsRead += cursor.rowsRead;
    const queued = rows.filter((r) => !r.learned);
    const due = queued.filter((r) => r.due_day <= today);
    const later = queued.find((r) => r.due_day > today);
    return {
      summary: {
        due: due.length,
        dueIds: due.map((r) => r.question_id),
        nextDueDay: later?.due_day ?? null,
        queued: queued.length,
        learned: rows.length - queued.length,
      },
      due,
    };
  }

  /** Inserts a report unless one exists for the question, then trims to MAX_REPORTS. */
  private insertReport(id: string, questionId: string, reason: string, note: string | null, createdAt: number) {
    this.sql.exec(
      `INSERT INTO reports (id, question_id, reason, note, created_at)
       SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM reports WHERE question_id = ?)
       ON CONFLICT (id) DO NOTHING`,
      id,
      questionId,
      reason,
      note,
      createdAt,
      questionId,
    );
    this.sql.exec(
      `DELETE FROM reports WHERE id IN (SELECT id FROM reports ORDER BY created_at DESC LIMIT -1 OFFSET ?)`,
      MAX_REPORTS,
    );
  }

  private lessonState(examId: string, unitId: string) {
    const exam = getExam(examId);
    const subject = exam?.subjects?.find((s) => s.units.some((u) => u.id === unitId));
    if (!subject) return undefined;
    const progress: Record<string, UnitProgress> = {};
    for (const u of subject.units) {
      const row = this.sql
        .exec<{ best_pct: number; stars: number; attempts: number }>(
          `SELECT best_pct, stars, attempts FROM units WHERE unit_id = ?`,
          u.id,
        )
        .toArray()[0];
      if (row) progress[u.id] = { unitId: u.id, bestPct: row.best_pct, stars: row.stars, attempts: row.attempts };
    }
    const skipped = this.getMeta<Profile>('profile')?.unlocked?.[subject.id] ?? 0;
    return unitState(subject.units, progress, skipped, unitId);
  }

  private setUser(userId: string) {
    this.sql.exec(`INSERT INTO meta (key, value) VALUES ('user_id', ?) ON CONFLICT (key) DO NOTHING`, userId);
  }

  private getMeta<T>(key: string): T | null {
    const row = this.sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, key).toArray()[0];
    return row ? (JSON.parse(row.value) as T) : null;
  }

  private setMeta(key: string, value: unknown) {
    this.sql.exec(
      `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      key,
      JSON.stringify(value),
    );
  }

  /** Returns false when the attempt ID already exists. */
  private insertAttempt(r: AttemptRow): boolean {
    const cursor = this.sql.exec(
      `INSERT INTO attempts (id, kind, exam_id, set_id, started_at, finished_at, day, duration_sec,
         total, correct, pct, xp, by_subject, by_topic, answers)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      r.id,
      r.kind,
      r.exam_id,
      r.set_id,
      r.started_at,
      r.finished_at,
      r.day,
      r.duration_sec,
      r.total,
      r.correct,
      r.pct,
      r.xp,
      r.by_subject,
      r.by_topic,
      r.answers,
    );
    cursor.toArray();
    return cursor.rowsWritten > 0;
  }

  /** Adds one attempt to the derived tables (topic stats, days, units, running totals). */
  private applyToDerived(r: AttemptRow, opts: { streak: boolean } = { streak: true }) {
    for (const t of JSON.parse(r.by_topic) as TopicScore[]) {
      this.sql.exec(
        `INSERT INTO topic_stats (topic_id, subject_id, attempts, correct, last_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (topic_id) DO UPDATE SET attempts = attempts + excluded.attempts,
           correct = correct + excluded.correct, last_at = max(last_at, excluded.last_at)`,
        t.topicId,
        t.subjectId,
        t.total,
        t.correct,
        r.finished_at,
      );
    }
    this.sql.exec(
      `INSERT INTO days (day, questions, correct, xp, seconds) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (day) DO UPDATE SET questions = questions + excluded.questions,
         correct = correct + excluded.correct, xp = xp + excluded.xp, seconds = seconds + excluded.seconds`,
      r.day,
      r.total,
      r.correct,
      r.xp,
      r.duration_sec,
    );
    if (r.kind === 'lesson') {
      this.sql.exec(
        `INSERT INTO units (unit_id, best_pct, stars, attempts) VALUES (?, ?, ?, 1)
         ON CONFLICT (unit_id) DO UPDATE SET best_pct = max(best_pct, excluded.best_pct),
           stars = max(stars, excluded.stars), attempts = attempts + 1`,
        r.set_id,
        r.pct,
        starsFor(r.pct),
      );
    }
    const run = opts.streak ? this.streakRunAround(r.day) : 0;
    const totals = this.sql
      .exec<{ attempts: number }>(
        `UPDATE totals SET xp = xp + ?, questions = questions + ?, correct = correct + ?, seconds = seconds + ?,
           attempts = attempts + 1, mocks = mocks + ?, longest_streak = max(longest_streak, ?)
         WHERE id = 1 RETURNING attempts`,
        r.xp,
        r.total,
        r.correct,
        r.duration_sec,
        r.kind === 'mock' ? 1 : 0,
        run,
      )
      .one();
    if (totals.attempts % ANSWER_DETAIL_TRIM_EVERY === 0) {
      // Keep per-question detail for the latest attempts only; aggregates stay in the derived tables.
      this.sql.exec(
        `UPDATE attempts SET answers = '[]' WHERE answers != '[]' AND id NOT IN
           (SELECT id FROM attempts ORDER BY finished_at DESC LIMIT ?)`,
        ANSWER_DETAIL_KEEP,
      );
    }
  }

  /** Length of the run of consecutive active days that contains `day` (within the streak window). */
  private streakRunAround(day: string): number {
    const days = new Set(
      this.sql
        .exec<{ day: string }>(
          `SELECT day FROM days WHERE day BETWEEN ? AND ?`,
          addDays(day, -STREAK_WINDOW_DAYS),
          addDays(day, STREAK_WINDOW_DAYS),
        )
        .toArray()
        .map((d) => d.day),
    );
    if (!days.has(day)) return 0;
    let run = 1;
    for (let d = addDays(day, -1); days.has(d); d = addDays(d, -1)) run++;
    for (let d = addDays(day, 1); days.has(d); d = addDays(d, 1)) run++;
    return run;
  }

  private applyPlacement(a: ScoredAttempt, nowMs: number) {
    const exam = getExam(a.examId);
    if (!exam?.subjects) return;
    const unlocks = placementUnlocks(exam.subjects, a.bySubject);
    const prev = this.getMeta<Profile>('profile');
    const unlocked = { ...(prev?.unlocked ?? {}) };
    for (const [k, v] of Object.entries(unlocks)) unlocked[k] = Math.max(unlocked[k] ?? 0, v);
    const profile: Profile = prev
      ? { ...prev, unlocked, placementPct: a.pct, updatedAt: nowMs }
      : {
          examId: a.examId,
          examDate: null,
          startMode: 'placement',
          dailyGoal: 10,
          unlocked,
          placementPct: a.pct,
          updatedAt: nowMs,
        };
    this.setMeta('profile', profile);
  }

  /**
   * The user's summary. Reads a bounded number of rows however long the history is: running totals
   * (1 row), active days in the streak window, units and topics (bounded by the catalog) and the last
   * 5 mocks (index on kind, finished_at).
   */
  private summary(userId: string, nowMs: number, stats?: { rowsRead: number }): ProgressSummary {
    const read = <T extends Record<string, SqlStorageValue>>(query: string, ...args: SqlStorageValue[]): T[] => {
      const cursor = this.sql.exec<T>(query, ...args);
      const rows = cursor.toArray();
      if (stats) stats.rowsRead += cursor.rowsRead;
      return rows;
    };
    const profile = this.getMeta<Profile>('profile');
    const today = bangkokDay(nowMs);
    const totals = read<TotalsRow>(`SELECT * FROM totals WHERE id = 1`)[0] ?? {
      xp: 0,
      questions: 0,
      correct: 0,
      seconds: 0,
      attempts: 0,
      mocks: 0,
      longest_streak: 0,
    };
    const days = read<{ day: string }>(`SELECT day FROM days WHERE day >= ?`, addDays(today, -STREAK_WINDOW_DAYS)).map(
      (d) => d.day,
    );
    const todayRow = read<{ questions: number; correct: number; xp: number }>(
      `SELECT questions, correct, xp FROM days WHERE day = ?`,
      today,
    )[0];
    const units: Record<string, UnitProgress> = {};
    for (const u of read<{ unit_id: string; best_pct: number; stars: number; attempts: number }>(`SELECT * FROM units`)) {
      units[u.unit_id] = { unitId: u.unit_id, bestPct: u.best_pct, stars: u.stars, attempts: u.attempts };
    }
    const topics = read<{ topic_id: string; subject_id: string; attempts: number; correct: number }>(
      `SELECT topic_id, subject_id, attempts, correct FROM topic_stats`,
    ).map((t) => ({ topicId: t.topic_id, subjectId: t.subject_id, attempts: t.attempts, correct: t.correct }));
    const exam = profile ? getExam(profile.examId) : undefined;
    const recentMocks = read<AttemptRow>(
      `SELECT * FROM attempts WHERE kind = 'mock' ORDER BY finished_at DESC LIMIT 5`,
    ).map(toSummary);
    const streak = computeStreak(days, today);
    const review = this.readReview(today, stats).summary;
    // Newest saved first (rowid follows inserts; finish times may arrive out of order).
    const recentAttemptIds = read<{ id: string }>(`SELECT id FROM attempts ORDER BY rowid DESC LIMIT ?`, RECENT_ATTEMPT_IDS).map(
      (r) => r.id,
    );
    return {
      userId,
      profile,
      xp: totals.xp,
      streak: { ...streak, longest: Math.max(streak.longest, totals.longest_streak) },
      today: { day: today, questions: todayRow?.questions ?? 0, correct: todayRow?.correct ?? 0, xp: todayRow?.xp ?? 0 },
      totals: {
        questions: totals.questions,
        correct: totals.correct,
        seconds: totals.seconds,
        attempts: totals.attempts,
        mocks: totals.mocks,
      },
      units,
      topics,
      readiness: exam?.subjects ? computeReadiness(exam.subjects, topics) : null,
      recentMocks,
      review,
      recentAttemptIds,
      updatedAt: nowMs,
    };
  }
}

/** The per-question detail of an attempt row: [questionId, choice, correct (0/1), timeMs]. */
function parseAnswers(json: string): { questionId: string; correct: boolean }[] {
  try {
    const rows = JSON.parse(json) as unknown;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((r) =>
      Array.isArray(r) && typeof r[0] === 'string' ? [{ questionId: r[0], correct: r[2] === 1 || r[2] === true }] : [],
    );
  } catch {
    return [];
  }
}

/** ISO 8601 for the export; a stored time outside the Date range (older data) stays as its number. */
function iso(ms: number): string {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? String(ms) : d.toISOString();
}

/** An attempt row for the learner's data export: the stored answers become readable objects. */
function toExportedAttempt(r: AttemptRow): ExportedAttempt {
  const answers = JSON.parse(r.answers) as [string, number | null, number, number][];
  const reviewed = SERVER_SCORED_KINDS.includes(r.kind as AttemptKind);
  return {
    id: r.id,
    kind: r.kind,
    examId: r.exam_id,
    setId: r.set_id,
    startedAt: iso(r.started_at),
    finishedAt: iso(r.finished_at),
    day: r.day,
    durationSec: r.duration_sec,
    total: r.total,
    correct: r.correct,
    pct: r.pct,
    xp: r.xp,
    bySubject: JSON.parse(r.by_subject) as SubjectScore[],
    byTopic: JSON.parse(r.by_topic) as TopicScore[],
    // Per-question results only where the learner got them after the set (server reviews); a
    // lesson's or drill's answers are checked one by one through /api/check, which the export
    // must not stand in for (it has no rate limit per question).
    answers: answers.map(([questionId, choice, correct, timeMs]) => ({
      questionId,
      choice,
      correct: reviewed ? correct === 1 : null,
      timeMs,
    })),
  };
}

function toSummary(r: AttemptRow): AttemptSummary {
  return {
    id: r.id,
    kind: r.kind as AttemptKind,
    setId: r.set_id,
    finishedAt: r.finished_at,
    day: r.day,
    total: r.total,
    correct: r.correct,
    pct: r.pct,
    xp: r.xp,
    durationSec: r.duration_sec,
    bySubject: JSON.parse(r.by_subject) as SubjectScore[],
    byTopic: JSON.parse(r.by_topic) as TopicScore[],
  };
}
