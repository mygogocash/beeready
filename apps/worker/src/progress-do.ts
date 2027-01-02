/**
 * UserProgress: one SQLite-backed Durable Object per Better Auth user ID.
 *
 * Holds the user's profile (onboarding answers), every finished set (lesson, drill, placement, mock
 * exam) with its answers, and derived tables for streaks, topic stats and unit progress. A finished
 * set is saved with one RPC and one transaction (answers are stored as JSON on the attempt row), so
 * a 30-question mock exam is one write, not thirty.
 *
 * D1 only holds Better Auth data. Moving a guest's progress to a Google account goes through
 * exportData() on the guest's object and importData() on the new user's object (see auth.ts).
 *
 * Weekly league (tab อันดับ): each accepted attempt's ranked XP (first mock attempt only, at most
 * RANKING_DAILY_XP_CAP a Bangkok day) is queued in rank_outbox in the attempt's transaction, then
 * sent to that week's WeeklyLeaderboard object, keyed by the attempt ID. A delta that cannot be
 * sent now is retried by an alarm, and GET /api/ranking sends what is queued before it reads.
 */
import {
  type AttemptKind,
  type AttemptSummary,
  type DataExport,
  type ExportedAttempt,
  type Profile,
  type ProgressSummary,
  type RecordAttemptResponse,
  type ScoredAnswer,
  type SubjectScore,
  type TopicScore,
  type UnitProgress,
  type DisplayNameResponse,
  SERVER_SCORED_KINDS,
  bangkokDay,
  addDays,
  computeReadiness,
  computeStreak,
  nicknameFor,
  placementUnlocks,
  previousWeekId,
  rankedXp,
  RANKING_DAILY_XP_CAP,
  starsFor,
  unitState,
  validateDisplayName,
  weekIdOf,
  weekStart,
} from '@beeready/shared';
import { DurableObject } from 'cloudflare:workers';

import { getExam } from './content';
import type { Env } from './env';
import { leaderboards } from './leaderboard-do';
import { KRU_OPS, KruStore, type KruOp } from './kru/store';

/** A minimal scored answer persisted in attempts.answers JSON. */
export interface StoredAnswer {
  questionId: string;
  choice: number | null;
  correct: boolean;
  timeMs: number;
}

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

type RevealedRow = { question_id: string; revealed_at: number };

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
  /** The analytics seed (see analyticsSeed), present once the analytics ID was first asked for. */
  analyticsSeed?: string;
  /** Questions whose answer the user has been shown, and when (schema v4; absent in older dumps). */
  revealed?: RevealedRow[];
  /** The weekly-league ledger (absent in dumps from before schema v3). */
  ranking?: RankingDump;
}

export interface RankingDump {
  /** The guest's user ID: its board rows are removed when its XP moves to the new account. */
  userId: string | null;
  displayName: string | null;
  /** Ranked XP per Bangkok day (recent days only). */
  days: { day: string; xp: number }[];
  /** Mock exams already taken (their retakes never count). */
  mocks: string[];
  /**
   * Attempts already charged to `days` (also ones a reset erased), with the ranked XP each was
   * given: a resend is not charged again, and a mock the account already took does not count twice.
   */
  receipts?: { id: string; day: string; kind: string; set_id: string; xp: number }[];
  /**
   * Set by exportForMove: the account this guest's weekly XP goes to (the first move's). A later
   * move to another account (after a move that took too long) copies the progress there, and the
   * weekly XP (also what the guest earned since) to this account, so both weeks go to one account.
   */
  movedTo?: string;
}

/**
 * Schema versions: 1 = first release; 2 = running totals (no full scan of attempts per summary);
 * 3 = the weekly-league ledger (rank_days, rank_mocks, rank_outbox), seeded from the mock exams
 * already taken; 4 = `revealed`, the questions whose answer the user has been shown (the AI tutor
 * answers only those), filled from the stored mocks and placements on migration. Migrations run in
 * ensureSchema().
 */
const SCHEMA_VERSION = 4;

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
/** Ranked XP per day is kept this long: only today's counts for the cap, older days for merges. */
const RANK_DAYS_KEEP = 14;
/** A queued board delta is retried this long after a failed send (then every RANK_RETRY_MAX_MS). */
const RANK_RETRY_MS = 30_000;
const RANK_RETRY_MAX_MS = 10 * 60_000;
const RANK_FLUSH_BATCH = 25;
/** Display-name changes per user in 24 hours. */
export const DISPLAY_NAME_CHANGES_PER_DAY = 10;
/**
 * A guest object being moved to an account (exportForMove) refuses writes this long, so nothing
 * is accepted between the snapshot and the erase. Bounded, in case the move fails half way.
 */
const MOVE_FENCE_MS = 2 * 60_000;
/** Ranking meta kept by "reset progress" with the ledger tables (see erase). */
const RANK_META_KEYS = ['display_name', 'display_name_changes', 'name_ver', 'name_sync', 'rank_moved_to'] as const;
/** How long a moved guest's object refuses writes before it deletes itself. */
const RETIRED_MS = DAY_MS;
/** Which account a guest's weekly XP goes to; committed once that account's import is confirmed. */
type RankClaim = { to: string; token: string; committed: boolean };
type MoveExport = { token: string; dump: ProgressDump } | { error: 'moving'; pending?: RankClaim };
const receiptKey = (id: string, kind: string, setId: string) => JSON.stringify([id, kind, setId]);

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
  `CREATE INDEX IF NOT EXISTS attempts_day ON attempts (day)`,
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
  // v3: the weekly-league ledger. It survives "reset progress" (see erase), so a reset cannot be
  // used to earn the day's capped XP again or to retake a mock exam for ranked XP.
  `CREATE TABLE IF NOT EXISTS rank_days (day TEXT PRIMARY KEY, xp INTEGER NOT NULL)`,
  // source: null for this user's own mock, or the guest it came from (importData).
  `CREATE TABLE IF NOT EXISTS rank_mocks (set_id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL, at INTEGER NOT NULL, source TEXT)`,
  // Deltas for the boards, sent and then deleted. from_user: a guest whose week moves here (sent
  // as one transfer, see WeeklyLeaderboard.transfer), xp may then be 0, and days holds the XP per
  // day it added to rank_days (given back if the board refuses the transfer).
  `CREATE TABLE IF NOT EXISTS rank_outbox (
     id TEXT PRIMARY KEY, week TEXT NOT NULL, xp INTEGER NOT NULL, at INTEGER NOT NULL, from_user TEXT, days TEXT)`,
  // Attempts already charged to rank_days (kept like rank_days), with their set: an attempt resent
  // after a reset is not charged again, and its ID cannot be reused for another set.
  // source as in rank_mocks.
  `CREATE TABLE IF NOT EXISTS rank_attempts (
     id TEXT PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, set_id TEXT NOT NULL, xp INTEGER NOT NULL DEFAULT 0, source TEXT)`,
  // Free-tier quota counters (excluded from erase() so resetting progress cannot bypass limits).
  `CREATE TABLE IF NOT EXISTS daily_quota (day TEXT PRIMARY KEY, questions INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS daily_checks (day TEXT PRIMARY KEY, question_ids TEXT NOT NULL)`,
  // v4: questions whose answer this user has been shown: checked in practice (GET /api/check) or in
  // a submitted mock or placement (POST /api/attempts). POST /api/tutor answers only these.
  `CREATE TABLE IF NOT EXISTS revealed (question_id TEXT PRIMARY KEY, revealed_at INTEGER NOT NULL)`,
];

type OutboxRow = { id: string; week: string; xp: number; at: number; from_user: string | null; days: string | null };

/**
 * Attempt kinds whose submission reveals its questions' answers: the server sends a review of every
 * question (mock exams and placement, SERVER_SCORED_KINDS). Lessons and drills reveal through
 * GET /api/check only, one checked question at a time.
 */
function revealsOnSubmit(kind: string): boolean {
  return (SERVER_SCORED_KINDS as readonly string[]).includes(kind);
}

/** Adds the question IDs of one attempt's answers ([questionId, choice, correct, timeMs] JSON) to `revealed`. */
const REVEAL_FROM_ANSWERS = `INSERT OR IGNORE INTO revealed (question_id, revealed_at)
  SELECT json_extract(value, '$[0]'), ? FROM json_each(?) WHERE json_type(value, '$[0]') = 'text'`;

type TotalsRow = {
  xp: number;
  questions: number;
  correct: number;
  seconds: number;
  attempts: number;
  mocks: number;
  longest_streak: number;
};

/**
 * The name of a learner's ครูผู้ช่วย object: a UserProgress of its own, apart from the ก.พ. object
 * (named by the user ID). A Worker without ครูผู้ช่วย (say a rollback to before it) never opens it,
 * so its "reset progress", which deletes all of the ก.พ. object's storage, can't touch this data.
 * Account deletion and the purge queue erase both objects (user-deletion.ts).
 */
export function kruObjectName(userId: string): string {
  return `kru:${userId}`;
}

/** The error message of every call to a deleted user's object (see eraseDeleted). */
export const USER_DELETED = 'user_deleted';

/** True for the error a call to a deleted user's object rejects with (RPC keeps only the message). */
export function isUserDeleted(e: unknown): boolean {
  return e instanceof Error && e.message === USER_DELETED;
}

const TOMBSTONE_TABLE = 'tombstone';
const ERASING_TABLE = 'erasing';

export class UserProgress extends DurableObject<Env> {
  /** False until the tables exist. erase() drops every table, so it resets this. */
  private schemaReady = false;
  /** True once eraseDeleted() ran: the user is gone and this object only holds its tombstone. */
  private deleted: boolean;
  /** True while eraseDeleted() is removing boards before deleteAll(); concurrent writes reject with USER_DELETED. */
  private erasing: boolean;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const markers = new Set(
      ctx.storage.sql
        .exec<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (?, ?)`, TOMBSTONE_TABLE, ERASING_TABLE)
        .toArray()
        .map((r) => r.name),
    );
    this.deleted = markers.has(TOMBSTONE_TABLE);
    this.erasing = markers.has(ERASING_TABLE);
  }

  private hasTable(name: string): boolean {
    return this.ctx.storage.sql.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, name).toArray().length > 0;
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
    if (this.deleted || this.erasing) throw new Error(USER_DELETED);
    if (this.schemaReady) return;
    const sql = this.ctx.storage.sql;
    // Cloudflare DO SQLite authorizer blocks PRAGMA user_version; use a zero-write meta point read instead
    // (also honors migration tests that downgrade meta.schema_version with schemaReady = false).
    if (this.hasTable('meta')) {
      const metaRow = sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema_version'`).toArray()[0];
      if (metaRow && Number(metaRow.value) === SCHEMA_VERSION) {
        this.schemaReady = true;
        return;
      }
    }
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
        // v2 -> v3: mock exams taken before the league existed have had their answers revealed, so
        // their retakes must not count either. Earlier XP is not put on any board.
        sql.exec(
          `INSERT INTO rank_mocks (set_id, attempt_id, at)
           SELECT set_id, id, MIN(finished_at) FROM attempts WHERE kind = 'mock' GROUP BY set_id
           ON CONFLICT (set_id) DO NOTHING`,
        );
      }
      if (version < 4) {
        // v3 → v4: every question of a stored mock or placement was revealed by its review. Practice
        // checks were not recorded before v4; the app checks such a question again when the tutor
        // answers 403. Attempts older than the latest 1,000 keep no per-question detail, so their
        // questions are not added (a retry of the same attempt reveals them, see recordAttempt).
        const rows = sql
          .exec<{ kind: string; answers: string; finished_at: number }>(`SELECT kind, answers, finished_at FROM attempts`)
          .toArray();
        for (const a of rows) {
          if (revealsOnSubmit(a.kind)) sql.exec(REVEAL_FROM_ANSWERS, a.finished_at, a.answers);
        }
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

  private emptySummary(userId: string, nowMs: number): ProgressSummary {
    const today = bangkokDay(nowMs);
    return {
      userId,
      profile: null,
      xp: 0,
      streak: { current: 0, longest: 0, practisedToday: false, atRisk: false },
      today: { day: today, questions: 0, correct: 0, xp: 0 },
      totals: { questions: 0, correct: 0, seconds: 0, attempts: 0, mocks: 0 },
      units: {},
      topics: [],
      readiness: null,
      recentMocks: [],
      displayName: null,
      nickname: nicknameFor(userId),
      updatedAt: nowMs,
    };
  }

  // ---- RPC methods -------------------------------------------------------------------------------

  /**
   * Reads only (no user ID is written). After an account is deleted, another device's 5-minute
   * session cookie cache can still reach this object: it answers USER_DELETED (401).
   */
  getSummary(userId: string, nowMs: number = Date.now()): ProgressSummary {
    if (this.deleted || this.erasing) throw new Error(USER_DELETED);
    if (!this.hasTable('meta')) return this.emptySummary(userId, nowMs);
    return this.summary(userId, nowMs);
  }

  saveProfile(userId: string, profile: Profile, nowMs: number = Date.now()): ProgressSummary | { error: 'moved' } {
    if (this.closed()) return { error: 'moved' };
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

  async recordAttempt(
    userId: string,
    attempt: ScoredAttempt,
    nowMs: number = Date.now(),
    opts?: { enforceDailyLimit?: number; quotaDay?: string; locked?: boolean },
  ): Promise<
    | (RecordAttemptResponse & { storedAnswers?: StoredAnswer[] })
    | { error: 'unit_locked' | 'attempt_conflict' | 'moved' }
    | { error: 'daily_limit'; used: number; limit: number }
    | { error: 'locked' }
  > {
    if (this.closed()) return { error: 'moved' };
    this.setUser(userId);
    const existing = this.sql.exec<AttemptRow>(`SELECT * FROM attempts WHERE id = ?`, attempt.id).toArray()[0];
    if (existing) {
      // A retry sends the same set (the stored attempt wins, whatever its answers). Another set
      // under a used ID is refused: the Worker would otherwise send that set's review (a mock's
      // answers) without recording it, leaving its first ranked attempt unused.
      if (!sameSet(existing, attempt)) return { error: 'attempt_conflict' };
      // A retry of a mock or placement gets its review again (POST /api/attempts), so it reveals
      // again too: this covers a set recorded before schema v4 whose answers were since compacted.
      if (revealsOnSubmit(attempt.kind)) this.insertRevealed(attempt.answers.map((a) => a.questionId), nowMs);
      return {
        attempt: toSummary(existing),
        summary: this.summary(userId, nowMs),
        duplicate: true,
        storedAnswers: parseStoredAnswers(existing.answers),
      };
    }
    // The attempt row can be gone (reset) while its ranked receipt stays: the ID still belongs to that set.
    const receipt = this.sql
      .exec<{ kind: string; set_id: string }>(`SELECT kind, set_id FROM rank_attempts WHERE id = ?`, attempt.id)
      .toArray()[0];
    if (receipt && (receipt.kind !== attempt.kind || receipt.set_id !== attempt.setId)) return { error: 'attempt_conflict' };
    if (opts?.locked) return { error: 'locked' };
    // Progression: a lesson only counts for a unit that is open on the user's path (done, skipped
    // by placement, or the current one).
    if (attempt.kind === 'lesson') {
      const state = this.lessonState(attempt.examId, attempt.setId);
      if (state === undefined || state === 'locked') return { error: 'unit_locked' };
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
    let quotaError: { error: 'daily_limit'; used: number; limit: number } | null = null;
    const ranked = this.ctx.storage.transactionSync(() => {
      if (opts?.enforceDailyLimit !== undefined && attempt.kind !== 'placement') {
        const qDay = opts.quotaDay ?? bangkokDay(nowMs);
        const used = this.questionsOn(qDay);
        if (used + attempt.total > opts.enforceDailyLimit) {
          quotaError = { error: 'daily_limit', used, limit: opts.enforceDailyLimit };
          return 0;
        }
        this.sql.exec(
          `INSERT INTO daily_quota (day, questions) VALUES (?, ?)
           ON CONFLICT (day) DO UPDATE SET questions = excluded.questions`,
          qDay,
          used + attempt.total,
        );
      }
      this.insertAttempt(row);
      this.applyToDerived(row);
      if (attempt.kind === 'placement') this.applyPlacement(attempt, nowMs);
      // A submitted mock or placement reveals its questions: its review shows every answer.
      if (revealsOnSubmit(row.kind)) this.sql.exec(REVEAL_FROM_ANSWERS, nowMs, row.answers);
      return this.queueRanked(attempt, nowMs);
    });
    if (quotaError) return quotaError;
    if (ranked > 0) await this.sendRankedSoon(nowMs);
    return { attempt: toSummary(row), summary: this.summary(userId, nowMs), duplicate: false };
  }

  // ---- weekly league -------------------------------------------------------------------------------

  /**
   * Sends a pending name change and the queued board deltas (oldest first). Safe to call at any
   * time and concurrently: the board ignores a delta it already has, and names carry a version.
   * Throws when the board cannot be reached; the alarm set when the work was queued retries it.
   */
  async flushRanking(): Promise<{ sent: number; left: number }> {
    const userId = this.userId();
    let sent = 0;
    let renameFailed: unknown = null;
    let sendFailed: unknown = null;
    if (userId) {
      // A board that refuses the rename must not hold back the XP for the others: the rename
      // stays pending (and is retried) while the deltas go out with the newest name version.
      await this.syncBoardName(userId).catch((e) => {
        renameFailed = e;
      });
      const ns = leaderboards(this.ctx.exports);
      // Each week's board on its own: one that fails keeps its rows queued (in order) and is
      // skipped for the rest of this flush, while the other weeks' rows still go out.
      const failedWeeks: string[] = [];
      for (;;) {
        const skip = failedWeeks.map(() => '?').join(', ');
        const rows = this.sql
          .exec<OutboxRow>(
            `SELECT id, week, xp, at, from_user, days FROM rank_outbox ${skip ? `WHERE week NOT IN (${skip})` : ''} ORDER BY at, id LIMIT ?`,
            ...failedWeeks,
            RANK_FLUSH_BATCH,
          )
          .toArray();
        if (rows.length === 0) break;
        for (const r of rows) {
          if (failedWeeks.includes(r.week)) continue;
          // Read for each delta: a rename while this loop waits must not be undone by it.
          const { name, nameVer } = this.boardIdentity(userId);
          const delta = { id: r.id, userId, name, nameVer, xp: r.xp, at: r.at };
          const board = ns.getByName(r.week);
          let taken = false;
          try {
            const res = r.from_user
              ? await board.transfer(r.week, { ...delta, fromUserId: r.from_user })
              : await board.addXp(r.week, delta);
            if (res.closed) console.warn(JSON.stringify({ event: 'ranking_delta_after_settle', week: r.week, xp: r.xp }));
            taken = 'taken' in res && !!res.taken;
            if (taken) console.warn(JSON.stringify({ event: 'ranking_guest_moved_elsewhere', week: r.week, xp: r.xp }));
          } catch (e) {
            failedWeeks.push(r.week);
            sendFailed ??= e;
            continue;
          }
          this.ctx.storage.transactionSync(() => {
            const done = this.sql.exec(`DELETE FROM rank_outbox WHERE id = ?`, r.id);
            done.toArray();
            // Another account has this guest's week: give back the daily cap the transfer used
            // (once, also when two sends of the row overlap).
            if (taken && done.rowsWritten > 0) {
              for (const [day, xp] of Object.entries(JSON.parse(r.days ?? '{}') as Record<string, number>)) {
                this.sql.exec(`UPDATE rank_days SET xp = max(0, xp - ?) WHERE day = ?`, xp, day);
              }
            }
          });
          sent++;
        }
      }
    }
    const left = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM rank_outbox`).one().n;
    if (!this.hasRankingWork() && !this.retired()) await this.ctx.storage.deleteAlarm();
    if (sendFailed ?? renameFailed) throw sendFailed ?? renameFailed;
    return { sent, left };
  }

  /** The alarm retries queued board deltas, backing off while the board cannot be reached. */
  async alarm(info?: AlarmInvocationInfo): Promise<void> {
    // A deleted user's object (eraseDeleted) keeps only its tombstone: nothing to send or delete.
    if (this.deleted || this.erasing) return;
    if (this.retired()) {
      // A guest moved to an account a day ago: nothing can be sent to it any more.
      await this.ctx.storage.deleteAll();
      this.schemaReady = false;
      return;
    }
    try {
      await this.flushRanking();
    } catch (e) {
      const tries = (info?.retryCount ?? 0) + 1;
      console.warn(JSON.stringify({ event: 'ranking_send_failed', tries, error: String(e) }));
      // The guest moved to an account while this send was on its way (finishMove): its one alarm
      // now deletes it a day later, and a retry must not replace it (it would end the late-write
      // fence early). Nothing can be sent from a moved guest anyway.
      if (this.retired()) return;
      await this.ctx.storage.setAlarm(Date.now() + Math.min(RANK_RETRY_MS * 2 ** Math.min(tries, 5), RANK_RETRY_MAX_MS));
    }
  }

  /**
   * Before a board is read (GET /api/ranking, either week): sends this user's pending name and
   * queued deltas (a board that cannot be reached only leaves it a little behind; the alarm
   * retries), and returns the name the user has on the board.
   */
  async prepareRanking(userId: string): Promise<{ name: string }> {
    if (this.deleted || this.erasing) throw new Error(USER_DELETED);
    if (!this.hasTable('meta')) return { name: nicknameFor(userId) };
    this.setUser(userId);
    if (this.hasRankingWork()) {
      await this.flushRanking().catch((e) => console.warn(JSON.stringify({ event: 'ranking_send_failed', tries: 0, error: String(e) })));
    }
    return { name: this.boardIdentity(userId).name };
  }

  /**
   * Sets the display name (null: back to the generated nickname) and renames the user's rows on
   * the current and previous week's boards. The Worker validates first; this checks again.
   */
  async setDisplayName(
    userId: string,
    name: string | null,
    nowMs: number = Date.now(),
  ): Promise<DisplayNameResponse | { error: 'too_many_renames' | 'moved' }> {
    if (this.closed()) return { error: 'moved' };
    this.setUser(userId);
    let clean: string | null = null;
    if (name !== null) {
      const check = validateDisplayName(name);
      if (!check.ok) throw new Error(`invalid display name: ${check.error}`);
      clean = check.name;
    }
    // The same name again is not a change; it only retries board renames that did not go through.
    if (clean !== this.getMeta<string>('display_name')) {
      // Each change renames rows on two boards: a few a day is plenty for a person.
      const changes = (this.getMeta<number[]>('display_name_changes') ?? []).filter((t) => t > nowMs - DAY_MS);
      if (changes.length >= DISPLAY_NAME_CHANGES_PER_DAY) return { error: 'too_many_renames' };
      this.ctx.storage.transactionSync(() => {
        this.setMeta('display_name_changes', [...changes, nowMs]);
        if (clean === null) this.sql.exec(`DELETE FROM meta WHERE key = 'display_name'`);
        else this.setMeta('display_name', clean);
        this.nameChanged();
      });
    }
    if (this.getMeta<boolean>('name_sync')) {
      // The name is saved either way; boards that cannot be reached now are renamed by the alarm.
      await this.ctx.storage.setAlarm(Date.now() + RANK_RETRY_MS);
      try {
        await this.syncBoardName(userId);
        if (!this.hasRankingWork() && !this.retired()) await this.ctx.storage.deleteAlarm();
      } catch (e) {
        console.warn(JSON.stringify({ event: 'ranking_rename_failed', error: String(e) }));
      }
    }
    return { displayName: clean, nickname: nicknameFor(userId) };
  }

  /**
   * Stores a question report: one per question per user (a new report replaces the reason and note),
   * at most REPORTS_PER_DAY new ones per 24 hours, kept 180 days and at most MAX_REPORTS.
   */
  addReport(report: { id: string; questionId: string; reason: string; note: string | null; createdAt: number }): ReportOutcome {
    this.ensureSchema();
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

  /**
   * The seed of this account's analytics ID (GET /api/analytics/id): the user ID it was first asked
   * for, kept in `meta`. importData() carries a guest's seed to the Google account they sign in with,
   * so their analytics ID stays the same. Objects from before analytics get the key on first use; no
   * table changes, so no schema version bump.
   */
  analyticsSeed(userId: string): { seed: string } | { error: 'moved' } {
    if (this.closed()) return { error: 'moved' };
    this.setUser(userId);
    this.sql.exec(`INSERT INTO meta (key, value) VALUES ('analytics_seed', ?) ON CONFLICT (key) DO NOTHING`, JSON.stringify(userId));
    return { seed: this.getMeta<string>('analytics_seed') ?? userId };
  }

  /** Remembers that the user was shown these questions' answers (GET /api/check). */
  markRevealed(questionIds: string[], nowMs: number = Date.now()): void {
    this.ctx.storage.transactionSync(() => this.insertRevealed(questionIds, nowMs));
  }

  private insertRevealed(questionIds: readonly string[], nowMs: number): void {
    for (const id of questionIds) {
      this.sql.exec(`INSERT OR IGNORE INTO revealed (question_id, revealed_at) VALUES (?, ?)`, id, nowMs);
    }
  }

  /** Whether the user has been shown this question's answer: checked in practice, or in a submitted mock or placement. */
  hasRevealed(questionId: string): boolean {
    if (this.deleted || this.erasing) throw new Error(USER_DELETED);
    if (!this.hasTable('meta')) return false;
    return this.sql.exec(`SELECT 1 FROM revealed WHERE question_id = ?`, questionId).toArray().length > 0;
  }

  /** For the scale benchmark in the tests: the rows one summary reads. */
  summaryCost(userId: string, nowMs: number = Date.now()): { rowsRead: number } {
    if (this.deleted || this.erasing) throw new Error(USER_DELETED);
    if (!this.hasTable('meta')) return { rowsRead: 0 };
    const stats = { rowsRead: 0 };
    this.summary(userId, nowMs, stats);
    return stats;
  }

  /**
   * The snapshot a guest → account move copies (moveProgress), taken together with a fence: until
   * the move erases this object (or endMove, if it fails), attempts and name changes are refused,
   * so nothing is accepted here after the snapshot and then lost. `seedAs` first fixes the analytics
   * seed inside the same call so the ID stays valid on the Google account.
   */
  exportForMove(toUserId: string, seedAs?: string): MoveExport {
    // One move at a time: a second sign-in of the same guest must not copy it to another account.
    if (this.closed()) return { error: 'moving' };
    const claim = this.getMeta<RankClaim>('rank_moved_to');
    // After the write fence lapses, check the destination before granting a new claim.
    if (claim && !claim.committed) return { error: 'moving', pending: claim };
    // The token ties finishMove and endMove to this move: a slow move whose fence lapsed must not
    // finish or lift the fence of a later one.
    const token = crypto.randomUUID();
    this.setMeta('moving', { at: Date.now(), token });
    if (!claim) this.setMeta('rank_moved_to', { to: toUserId, token, committed: false } satisfies RankClaim);
    const dump = this.exportData(seedAs);
    if (dump.ranking) dump.ranking.movedTo = claim?.to ?? toUserId;
    return { token, dump };
  }

  /**
   * The move's import failed: lifts its fence (the guest stays). Its claim on the weekly XP is
   * given back when the account took nothing of it (`imported` false), confirmed when it did, and
   * left pending for the next sign-in to reconcile when the destination is unreachable.
   */
  endMove(token: string, imported: boolean | null = false): void {
    if (this.getMeta<{ token: string }>('moving')?.token === token) this.sql.exec(`DELETE FROM meta WHERE key = 'moving'`);
    const claim = this.getMeta<RankClaim>('rank_moved_to');
    if (!claim || claim.token !== token || claim.committed) return;
    if (imported === false) this.sql.exec(`DELETE FROM meta WHERE key = 'rank_moved_to'`);
    else if (imported === true) this.setMeta('rank_moved_to', { ...claim, committed: true });
  }

  /**
   * The last step of a move: erases this object, but only while exportForMove's fence still
   * stands, so nothing was accepted after the snapshot. False when the fence has lapsed (the move
   * took too long): nothing is erased, and the move fails rather than lose those writes.
   */
  async finishMove(token: string, toUserId: string): Promise<boolean> {
    // The import went through: the claim of the account it went to is confirmed, even if the
    // fence has lapsed (the guest is then kept, and the weekly XP stays with that account).
    const claim = this.getMeta<RankClaim>('rank_moved_to');
    if (claim && !claim.committed && claim.token === token && claim.to === toUserId) {
      this.setMeta('rank_moved_to', { ...claim, committed: true });
    }
    if (!this.moving() || this.getMeta<{ token: string }>('moving')?.token !== token) return false;
    await this.erase();
    // A request already signed in as the guest may still arrive: it is refused (401
    // session_moved, and the app sends it again to the account) instead of starting a new guest
    // here. The object deletes itself a day later.
    this.setMeta('retired', Date.now());
    await this.ctx.storage.setAlarm(Date.now() + RETIRED_MS);
    return true;
  }

  /** Resolves a lost import reply and fences any import for this token still in flight. */
  settleMove(guestId: string, token: string): boolean {
    return this.ctx.storage.transactionSync(() => {
      const key = `rank_move:${guestId}:${token}`;
      if (this.getMeta<boolean>(key) === true) return true;
      this.setMeta(key, false);
      return false;
    });
  }

  /**
   * Everything this user has, for a move to another account. `seedAs` first fixes the analytics seed
   * (as analyticsSeed() would), in the same call: nothing (a reset, an ID request) can come between
   * the seed and the snapshot.
   */
  exportData(seedAs?: string): ProgressDump {
    // A guest deleted meanwhile (say by the clean-up) has nothing left to move.
    if (this.deleted || this.erasing) return { version: 1, profile: null, attempts: [], reports: [] };
    if (!seedAs && !this.hasTable('meta')) {
      return {
        version: 1,
        profile: null,
        attempts: [],
        reports: [],
        revealed: [],
        ranking: { userId: this.ctx.id.name ?? null, displayName: null, days: [], mocks: [], receipts: [] },
      };
    }
    if (seedAs) {
      this.sql.exec(`INSERT INTO meta (key, value) VALUES ('analytics_seed', ?) ON CONFLICT (key) DO NOTHING`, JSON.stringify(seedAs));
    }
    const analyticsSeed = this.getMeta<string>('analytics_seed');
    return {
      version: 1,
      profile: this.getMeta<Profile>('profile'),
      attempts: this.sql.exec<AttemptRow>(`SELECT * FROM attempts ORDER BY finished_at`).toArray(),
      reports: this.sql.exec<ReportRow>(`SELECT * FROM reports`).toArray(),
      ...(analyticsSeed ? { analyticsSeed } : {}),
      revealed: this.sql.exec<RevealedRow>(`SELECT question_id, revealed_at FROM revealed`).toArray(),
      ranking: {
        userId: this.userId(),
        displayName: this.getMeta<string>('display_name'),
        days: this.sql.exec<{ day: string; xp: number }>(`SELECT day, xp FROM rank_days ORDER BY day`).toArray(),
        mocks: this.sql.exec<{ set_id: string }>(`SELECT set_id FROM rank_mocks`).toArray().map((r) => r.set_id),
        receipts: this.sql
          .exec<{ id: string; day: string; kind: string; set_id: string; xp: number }>(`SELECT id, day, kind, set_id, xp FROM rank_attempts`)
          .toArray(),
      },
    };
  }

  /**
   * The learner's own data for GET /api/account/export: profile, stats, every attempt with the
   * learner's answers, their question reports, and the questions whose answer they were shown (the
   * AI tutor's `revealed` table). Answers are the learner's choice, plus whether it was right for
   * mock exams and placement (shown in their review after the set), never the answer key. Reads only.
   */
  exportForLearner(nowMs: number = Date.now()): Pick<DataExport, 'profile' | 'stats' | 'attempts' | 'reports' | 'revealed' | 'ranking'> {
    if (this.deleted || this.erasing) throw new Error(USER_DELETED);
    if (!this.hasTable('meta')) {
      const s = this.emptySummary('', nowMs);
      return {
        profile: null,
        stats: {
          xp: s.xp,
          streak: s.streak,
          totals: s.totals,
          readiness: s.readiness,
          units: [],
          topics: [],
          days: [],
        },
        attempts: [],
        reports: [],
        revealed: [],
        ranking: {
          displayName: null,
          nickname: this.ctx.id.name ? nicknameFor(this.ctx.id.name) : null,
          days: [],
          attempts: [],
          mocksTaken: [],
          pending: [],
        },
      };
    }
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
      revealed: this.sql
        .exec<{ question_id: string; revealed_at: number }>(`SELECT question_id, revealed_at FROM revealed ORDER BY revealed_at, question_id`)
        .toArray()
        .map((r) => ({ questionId: r.question_id, revealedAt: iso(r.revealed_at) })),
      ranking: this.rankingForLearner(),
    };
  }

  /** The weekly league's part of the learner's export (internal bookkeeping left out). */
  private rankingForLearner(): DataExport['ranking'] {
    const userId = this.userId();
    return {
      displayName: this.getMeta<string>('display_name'),
      nickname: userId ? nicknameFor(userId) : null,
      days: this.sql
        .exec<{ day: string; xp: number }>(`SELECT day, xp FROM rank_days ORDER BY day`)
        .toArray()
        .map((d) => ({ day: d.day, xp: d.xp })),
      attempts: this.sql
        .exec<{ id: string; day: string; kind: string; set_id: string; xp: number }>(`SELECT id, day, kind, set_id, xp FROM rank_attempts ORDER BY day, id`)
        .toArray()
        .map((r) => ({ id: r.id, day: r.day, kind: r.kind, setId: r.set_id, xp: r.xp })),
      mocksTaken: this.sql.exec<{ set_id: string }>(`SELECT set_id FROM rank_mocks ORDER BY at, set_id`).toArray().map((r) => r.set_id),
      pending: this.sql
        .exec<{ week: string; xp: number }>(`SELECT week, xp FROM rank_outbox ORDER BY at, id`)
        .toArray()
        .map((r) => ({ week: r.week, xp: r.xp })),
    };
  }

  /**
   * Merges another user's data into this one (guest → signed-in account). Safe to repeat.
   *
   * Weekly league: the guest's rows leave the current and previous week's boards, and their ranked
   * XP of those weeks moves to this user, capped per day together with this user's own (so signing
   * guests into one account cannot add more than the daily cap), one board transfer per week. A
   * week that has settled keeps the guest's row. The guest's mock exams count as taken here, and
   * the guest's display name is kept if this user has none.
   */
  async importData(
    dump: ProgressDump,
    nowMs: number = Date.now(),
    userId?: string,
    move?: { guestId: string; token: string },
  ): Promise<{ attemptsAdded: number; cancelled?: true }> {
    const moveKey = move ? `rank_move:${move.guestId}:${move.token}` : null;
    if (moveKey && this.getMeta<boolean>(moveKey) === false) return { attemptsAdded: 0, cancelled: true };
    if (userId) this.setUser(userId);
    let added = 0;
    const currentWeek = weekIdOf(nowMs);
    const boardWeeks = [currentWeek, previousWeekId(currentWeek)];
    this.ctx.storage.transactionSync(() => {
      if (moveKey) this.setMeta(moveKey, true);
      // Mocks and charged attempts this user has apart from this guest (its own, or another
      // guest's that already counted here), by where they came from, not by attempt ID.
      const source = dump.ranking?.userId ?? 'import';
      const mocks = this.sql
        .exec<{ set_id: string }>(`SELECT set_id FROM rank_mocks WHERE source IS NULL OR source != ?`, source)
        .toArray();
      const receipts = this.sql
        .exec<{ id: string; kind: string; set_id: string }>(`SELECT id, kind, set_id FROM rank_attempts WHERE source IS NULL OR source != ?`, source)
        .toArray();
      const own = {
        mocks: new Set(mocks.map((m) => m.set_id)),
        receipts: new Set(receipts.map((r) => receiptKey(r.id, r.kind, r.set_id))),
      };
      const mine = this.getMeta<Profile>('profile');
      if (dump.profile) {
        if (!mine) {
          // The guest's own time: an edit the learner made after the snapshot (refused by the move,
          // still on the device) is newer, and the next sync sends it.
          this.setMeta('profile', { ...dump.profile, updatedAt: dump.profile.updatedAt ?? nowMs });
        } else {
          const unlocked = { ...mine.unlocked };
          for (const [k, v] of Object.entries(dump.profile.unlocked ?? {})) unlocked[k] = Math.max(unlocked[k] ?? 0, v);
          this.setMeta('profile', {
            ...mine,
            examDate: mine.examDate ?? dump.profile.examDate,
            placementPct: mine.placementPct ?? dump.profile.placementPct,
            unlocked,
            updatedAt: Math.max(mine.updatedAt ?? 0, dump.profile.updatedAt ?? 0),
          });
        }
      }
      // The reveals with the time each answer was first shown: the earlier of the two objects' times.
      for (const r of dump.revealed ?? []) {
        this.sql.exec(
          `INSERT INTO revealed (question_id, revealed_at) VALUES (?, ?)
           ON CONFLICT (question_id) DO UPDATE SET revealed_at = min(revealed_at, excluded.revealed_at)`,
          r.question_id,
          r.revealed_at,
        );
      }
      for (const row of dump.attempts) {
        if (this.insertAttempt(row)) {
          this.applyToDerived(row, { streak: false });
          added += 1;
        }
        // A dump from before schema v3 has no `revealed` list: rebuild the mock and placement reveals
        // from its attempts (the set's finish time). Reveals already imported above keep their time.
        if (revealsOnSubmit(row.kind)) this.sql.exec(REVEAL_FROM_ANSWERS, row.finished_at, row.answers);
      }
      if (added > 0) {
        // The longest streak once for the whole import, not once per imported attempt.
        const days = this.sql.exec<{ day: string }>(`SELECT day FROM days ORDER BY day`).toArray().map((d) => d.day);
        const longest = days.length ? computeStreak(days, days[days.length - 1]!).longest : 0;
        this.sql.exec(`UPDATE totals SET longest_streak = max(longest_streak, ?) WHERE id = 1`, longest);
      }
      for (const r of dump.reports) this.insertReport(r.id, r.question_id, r.reason, r.note, r.created_at);
      // A new Google account takes the guest's analytics identity only when it is the original
      // move destination (or no destination claim exists); an account that already has one keeps it.
      const seedAllowed = !dump.ranking?.movedTo || !userId || dump.ranking.movedTo === userId;
      if (seedAllowed && typeof dump.analyticsSeed === 'string' && dump.analyticsSeed) {
        this.sql.exec(
          `INSERT INTO meta (key, value) VALUES ('analytics_seed', ?) ON CONFLICT (key) DO NOTHING`,
          JSON.stringify(dump.analyticsSeed),
        );
      }
      for (const row of dump.attempts) {
        if (row.kind === 'mock') {
          this.sql.exec(
            `INSERT INTO rank_mocks (set_id, attempt_id, at, source) VALUES (?, ?, ?, ?) ON CONFLICT (set_id) DO NOTHING`,
            row.set_id,
            row.id,
            row.finished_at,
            source,
          );
        }
      }
      if (dump.ranking) this.mergeRanking(dump.ranking, boardWeeks, own, nowMs);
    });
    // The guest's weeks move as transfers in the outbox (one board step each: the guest's row
    // leaves and this user gets the XP), with everything else still queued, including what an
    // earlier try of this move left: a backup alarm first, then a send now.
    if (this.hasRankingWork()) {
      // If the alarm cannot be registered, keep the guest so a later sign-in can retry delivery.
      // settleMove can still see that this destination committed its claim.
      await this.ctx.storage.setAlarm(Date.now() + RANK_RETRY_MS);
      try {
        await this.flushRanking();
      } catch (e) {
        console.warn(JSON.stringify({ event: 'ranking_send_failed', tries: 0, error: String(e) }));
      }
    }
    return { attemptsAdded: added };
  }

  /** Questions answered on a Bangkok day, not counting the placement test (the free daily limit, access.ts). */
  questionsOn(day: string): number {
    if (this.deleted || this.erasing) throw new Error(USER_DELETED);
    if (!this.hasTable('attempts') && !this.hasTable('daily_quota')) return 0;
    const quota = this.sql.exec<{ q: number }>(`SELECT questions AS q FROM daily_quota WHERE day = ?`, day).toArray()[0]?.q ?? 0;
    const attempts =
      this.sql.exec<{ n: number }>(`SELECT COALESCE(SUM(total), 0) AS n FROM attempts WHERE day = ? AND kind != 'placement'`, day).toArray()[0]
        ?.n ?? 0;
    return Math.max(quota, attempts);
  }

  /**
   * Checks free-tier daily check quota (when `limit !== null`) and records the revealed question ID
   * in a single SQLite transaction and DO RPC.
   */
  consumeAndRevealCheck(day: string, questionId: string, limit: number | null, nowMs: number = Date.now()): boolean {
    this.ensureSchema();
    return this.ctx.storage.transactionSync(() => {
      if (limit !== null && !this.consumeCheckInner(day, questionId, limit)) return false;
      this.insertRevealed([questionId], nowMs);
      return true;
    });
  }

  /**
   * Free-tier quota for GET /api/check: tracks distinct practice question IDs checked today in a
   * separate table so checking a set doesn't double-charge the attempt submit, and re-checking the
   * same question doesn't burn quota twice.
   */
  consumeCheck(day: string, questionId: string, limit: number): boolean {
    this.ensureSchema();
    return this.ctx.storage.transactionSync(() => this.consumeCheckInner(day, questionId, limit));
  }

  private consumeCheckInner(day: string, questionId: string, limit: number): boolean {
    const row = this.sql.exec<{ question_ids: string }>(`SELECT question_ids FROM daily_checks WHERE day = ?`, day).toArray()[0];
    let ids: string[] = [];
    if (row) {
      try {
        const parsed = JSON.parse(row.question_ids);
        if (Array.isArray(parsed)) ids = parsed.filter((x): x is string => typeof x === 'string');
      } catch {
        ids = [];
      }
    }
    const set = new Set(ids);
    if (set.has(questionId)) return true;
    if (set.size >= limit) return false;
    set.add(questionId);
    this.sql.exec(
      `INSERT INTO daily_checks (day, question_ids) VALUES (?, ?)
       ON CONFLICT (day) DO UPDATE SET question_ids = excluded.question_ids`,
      day,
      JSON.stringify([...set]),
    );
    return true;
  }

  /**
   * ครูผู้ช่วย data (src/kru/store.ts), called only on the learner's ครูผู้ช่วย object
   * (kruObjectName). Deletion erases that object too, and its tombstone then blocks every op.
   */
  kru(op: KruOp, input?: unknown): unknown {
    if (!KRU_OPS.includes(op)) throw new Error(`unknown kru op: ${String(op)}`);
    const store = this.kruStore();
    return (store[op] as (input: unknown) => unknown).call(store, input);
  }

  /** The ครูผู้ช่วย part of the data export (on the ครูผู้ช่วย object), or null before any. */
  exportKru(): DataExport['kru'] {
    if (this.deleted || this.erasing) throw new Error(USER_DELETED);
    return this.hasTable('kru_meta') ? this.kruStore().exportAll() : null;
  }

  /** Made once per object instance (its constructor runs the schema checks); dropped on erase. */
  private kruCache: KruStore | null = null;

  private kruStore(): KruStore {
    // Decoupled from this.sql: kru:<id> DOs never initialize unused ก.พ. tables.
    if (this.deleted || this.erasing) throw new Error(USER_DELETED);
    this.kruCache ??= new KruStore(this.ctx.storage.sql, (fn) => this.ctx.storage.transactionSync(fn));
    return this.kruCache;
  }

  /**
   * "Reset progress" of the ก.พ. app: erases its tables while keeping ครูผู้ช่วย data (kru_*),
   * free-tier quota counters (daily_quota, daily_checks), and — when keepRanking is true — the
   * weekly-league ledger and display name (so a reset cannot earn capped XP again or retake a mock
   * for ranked XP).
   */
  async erase(opts: { keepRanking?: boolean } = {}): Promise<{ ok: true } | { error: 'moved' }> {
    if (this.deleted || this.erasing) throw new Error(USER_DELETED);
    // "Reset progress" while this guest is being moved: refused like any other write (the fence
    // would not survive the reset, and the move would erase what is saved after it).
    if (opts.keepRanking && this.closed()) return { error: 'moved' };
    if (opts.keepRanking) {
      if (!this.hasTable('meta')) return { ok: true };
      this.ensureSchema();
      const sql = this.ctx.storage.sql;
      this.ctx.storage.transactionSync(() => {
        // WSEC-14: atomic in-place delete preserving rank_*, daily_quota, daily_checks, kru_*, and ranking meta keys.
        for (const t of ['attempts', 'topic_stats', 'days', 'units', 'reports', 'revealed']) {
          sql.exec(`DELETE FROM ${t}`);
        }
        sql.exec(
          `UPDATE totals SET xp = 0, questions = 0, correct = 0, seconds = 0, attempts = 0, mocks = 0, longest_streak = 0 WHERE id = 1`,
        );
        const keptKeys = ['user_id', 'schema_version', ...RANK_META_KEYS];
        const placeholders = keptKeys.map(() => '?').join(', ');
        sql.exec(
          `DELETE FROM meta WHERE key NOT IN (${placeholders}) AND key NOT GLOB 'rank_merged:*' AND key NOT GLOB 'rank_move:*'`,
          ...keptKeys,
        );
      });
      if (this.hasRankingWork()) await this.ctx.storage.setAlarm(Date.now() + RANK_RETRY_MS);
      return { ok: true };
    }
    const sql = this.ctx.storage.sql;
    this.ctx.storage.transactionSync(() => {
      const tables = sql
        .exec<{ name: string }>(
          `SELECT name FROM sqlite_master WHERE type = 'table'
           AND name NOT LIKE 'kru\\_%' ESCAPE '\\'
           AND name NOT IN ('daily_quota', 'daily_checks')
           AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
           AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'`,
        )
        .toArray()
        .map((t) => t.name);
      for (const t of tables) sql.exec(`DROP TABLE "${t.replace(/"/g, '""')}"`);
    });
    await this.ctx.storage.deleteAlarm();
    // The ก.พ. tables come back empty on the next call.
    this.schemaReady = false;
    return { ok: true };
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
    // Mark erasing in memory and durably before releasing concurrency for board RPCs,
    // so concurrent reads/writes immediately reject with USER_DELETED.
    this.erasing = true;
    this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      sql.exec(`CREATE TABLE IF NOT EXISTS ${ERASING_TABLE} (started_at INTEGER NOT NULL)`);
      sql.exec(`INSERT INTO ${ERASING_TABLE} (started_at) VALUES (?)`, nowMs);
    });
    // Off the weekly boards outside blockConcurrencyWhile: when a board cannot be reached this
    // throws before anything is erased, and the purge queue calls it again.
    await this.leaveBoards(nowMs);
    await this.ctx.blockConcurrencyWhile(async () => {
      if (this.deleted) return;
      this.kruCache = null;
      await this.ctx.storage.deleteAll();
      // A pending ranking retry or a moved guest's clean-up: nothing is left for it to do.
      await this.ctx.storage.deleteAlarm();
      this.schemaReady = false;
      const sql = this.ctx.storage.sql;
      this.ctx.storage.transactionSync(() => {
        sql.exec(`CREATE TABLE ${TOMBSTONE_TABLE} (deleted_at INTEGER NOT NULL)`);
        sql.exec(`INSERT INTO ${TOMBSTONE_TABLE} (deleted_at) VALUES (?)`, nowMs);
      });
      this.deleted = true;
      this.erasing = false;
    });
  }

  // ---- internals ---------------------------------------------------------------------------------

  /**
   * A deleted user leaves the current and previous week's boards (the only ones shown; a board is
   * deleted 5 weeks after its week ends): an open week drops the row, a settled week keeps its
   * standings with the row under the generated nickname (WeeklyLeaderboard.eraseUser). So do the
   * guests whose transfers this user has not sent yet. Only a user who may be on those boards
   * (ranked XP in those weeks, a chosen name, or board work queued) calls them: a guest moved to
   * an account (already erased) or long inactive (the clean-up) does not.
   */
  private async leaveBoards(nowMs: number) {
    if (!this.hasTable('meta')) return;
    const sql = this.ctx.storage.sql;
    const userId = sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'user_id'`).toArray()[0]?.value ?? this.ctx.id.name ?? null;
    if (!userId) return;
    const current = weekIdOf(nowMs);
    const weeks = [current, previousWeekId(current)];
    const firstDay = bangkokDay(weekStart(weeks[1]!)!);
    const hasRankDays = this.hasTable('rank_days');
    const hasOutboxTable = this.hasTable('rank_outbox');
    const ranked = hasRankDays && sql.exec(`SELECT 1 FROM rank_days WHERE day >= ? AND xp > 0 LIMIT 1`, firstDay).toArray().length > 0;
    const displayName = sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'display_name'`).toArray()[0]?.value ?? null;
    const nameSync = sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'name_sync'`).toArray()[0]?.value ?? null;
    const hasOutbox = hasOutboxTable && sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM rank_outbox`).one().n > 0;
    if (!ranked && displayName === null && !hasOutbox && !nameSync) return;
    const guests = hasOutboxTable
      ? sql.exec<{ from_user: string }>(`SELECT DISTINCT from_user FROM rank_outbox WHERE from_user IS NOT NULL`).toArray().map((r) => r.from_user)
      : [];
    const ns = leaderboards(this.ctx.exports);
    await Promise.all(
      weeks.map(async (w) => {
        const board = ns.getByName(w);
        for (const id of [userId, ...guests]) await board.eraseUser(w, id, nowMs);
      }),
    );
  }

  /** The user this object belongs to (stored on first use; the object's name as a fallback). */
  private userId(): string | null {
    return this.sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'user_id'`).toArray()[0]?.value ?? this.ctx.id.name ?? null;
  }

  /** The name on the board (display name or nickname) and its version (see nameChanged). */
  private boardIdentity(userId: string): { name: string; nameVer: number } {
    return { name: this.getMeta<string>('display_name') ?? nicknameFor(userId), nameVer: this.getMeta<number>('name_ver') ?? 0 };
  }

  /**
   * After the display name changed (set, cleared, or adopted from a guest): a new version, and a
   * rename of this user's rows on the current and previous week's boards still to send.
   */
  private nameChanged() {
    this.setMeta('name_ver', (this.getMeta<number>('name_ver') ?? 0) + 1);
    this.setMeta('name_sync', true);
  }

  /** Sends a pending rename to the current and previous week's boards. Throws on failure. */
  private async syncBoardName(userId: string) {
    if (!this.getMeta<boolean>('name_sync')) return;
    const { name, nameVer } = this.boardIdentity(userId);
    const ns = leaderboards(this.ctx.exports);
    const current = weekIdOf(Date.now());
    await Promise.all([current, previousWeekId(current)].map((w) => ns.getByName(w).rename(w, userId, name, nameVer)));
    // Done, unless the name changed again while the renames were on their way.
    if ((this.getMeta<number>('name_ver') ?? 0) === nameVer) this.sql.exec(`DELETE FROM meta WHERE key = 'name_sync'`);
  }

  /** Deltas still to send, or a rename. */
  private hasRankingWork(): boolean {
    return this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM rank_outbox`).one().n > 0 || !!this.getMeta<boolean>('name_sync');
  }

  /**
   * True while exportForMove's fence stands. On this object's clock, at the time of the write (not
   * the time the Worker stamped on the request, which can be earlier than the snapshot).
   */
  private moving(): boolean {
    const fence = this.getMeta<{ at: number }>('moving');
    return fence !== null && Date.now() - fence.at < MOVE_FENCE_MS;
  }

  /** Writes are refused while a move holds the fence, and for good once the guest has moved. */
  private closed(): boolean {
    return this.moving() || this.retired();
  }

  /** A guest erased by its move: it only waits for its alarm to delete it. */
  private retired(): boolean {
    return this.getMeta<number>('retired') !== null;
  }

  /**
   * Inside the attempt's transaction: the attempt's ranked XP (rankedXp), counted on the server's
   * day and week at acceptance, added to the day's total and queued for the week's board.
   */
  private queueRanked(a: ScoredAttempt, nowMs: number): number {
    const day = bangkokDay(nowMs);
    const cutoff = addDays(day, -RANK_DAYS_KEEP);
    this.sql.exec(`DELETE FROM rank_days WHERE day < ?`, cutoff);
    this.sql.exec(`DELETE FROM rank_attempts WHERE day < ?`, cutoff);
    // A mock is taken once its answers are out, whatever happens to its ranked XP below.
    let mockTakenBefore = false;
    if (a.kind === 'mock') {
      const cursor = this.sql.exec(
        `INSERT INTO rank_mocks (set_id, attempt_id, at) VALUES (?, ?, ?) ON CONFLICT (set_id) DO NOTHING`,
        a.setId,
        a.id,
        nowMs,
      );
      cursor.toArray();
      mockTakenBefore = cursor.rowsWritten === 0;
    }
    // Charged before (the attempt was resent after a reset erased it): not again.
    const receipt = this.sql.exec(
      `INSERT INTO rank_attempts (id, day, kind, set_id) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      a.id,
      day,
      a.kind,
      a.setId,
    );
    receipt.toArray();
    if (receipt.rowsWritten === 0) return 0;
    const today = this.sql.exec<{ xp: number }>(`SELECT xp FROM rank_days WHERE day = ?`, day).toArray()[0]?.xp ?? 0;
    const xp = rankedXp({ kind: a.kind, xp: a.xp, mockTakenBefore, rankedToday: today });
    if (xp <= 0) return 0;
    this.sql.exec(`UPDATE rank_attempts SET xp = ? WHERE id = ?`, xp, a.id);
    this.sql.exec(
      `INSERT INTO rank_days (day, xp) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET xp = xp + excluded.xp`,
      day,
      xp,
    );
    this.sql.exec(
      `INSERT INTO rank_outbox (id, week, xp, at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      a.id,
      weekIdOf(nowMs),
      xp,
      nowMs,
    );
    return xp;
  }

  /**
   * A guest's ranked XP joins this user's (importData). Per day, only what the guest has not given
   * yet and what still fits under this user's cap is added (a mock this user had taken itself
   * counts once); the current and previous week are queued as one transfer each (the guest's row
   * leaves, this user gets the added XP), so a repeated move adds only what the guest earned since.
   * A guest whose weekly XP went to another account (movedTo) adds its mocks and receipts only.
   */
  private mergeRanking(
    r: RankingDump,
    boardWeeks: string[],
    own: { mocks: Set<string>; receipts: Set<string> },
    nowMs: number,
  ): void {
    const source = r.userId ?? 'import';
    if (r.displayName && !this.getMeta<string>('display_name')) {
      // Renames this user's existing rows too, even when the merge adds no XP.
      this.setMeta('display_name', r.displayName);
      this.nameChanged();
    }
    for (const setId of r.mocks) {
      this.sql.exec(
        `INSERT INTO rank_mocks (set_id, attempt_id, at, source) VALUES (?, ?, ?, ?) ON CONFLICT (set_id) DO NOTHING`,
        setId,
        `merged:${source}`,
        nowMs,
        source,
      );
    }
    for (const rc of r.receipts ?? []) {
      this.sql.exec(
        `INSERT INTO rank_attempts (id, day, kind, set_id, xp, source) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
        rc.id,
        rc.day,
        rc.kind,
        rc.set_id,
        rc.xp ?? 0,
        source,
      );
    }
    if (!r.userId || r.userId === this.userId()) return;
    // The guest's weekly XP already went to another account (an earlier move that took too long).
    if (r.movedTo && r.movedTo !== this.userId()) return;
    // What already counted here stays behind: an attempt this user was charged for too (the same
    // set sent to both), and a mock this user had taken.
    const overlap = new Map<string, number>();
    for (const rc of r.receipts ?? []) {
      if (own.receipts.has(receiptKey(rc.id, rc.kind, rc.set_id)) || (rc.kind === 'mock' && own.mocks.has(rc.set_id))) {
        overlap.set(rc.day, (overlap.get(rc.day) ?? 0) + (rc.xp ?? 0));
      }
    }
    // What this guest already gave per day (a move can be retried after the guest earned more):
    // only the rest is added, and each move gets new transfer IDs.
    const mergedKey = `rank_merged:${r.userId}`;
    const merged = this.getMeta<{ moves: number; days: Record<string, number> }>(mergedKey) ?? { moves: 0, days: {} };
    merged.moves += 1;
    const byWeek = new Map<string, { xp: number; days: Record<string, number> }>();
    const firstDay = bangkokDay(weekStart(boardWeeks[boardWeeks.length - 1]!)!);
    for (const { day, xp: dayXp } of r.days) {
      if (day < firstDay || !(dayXp > 0)) continue;
      const guestXp = Math.max(0, Math.floor(dayXp) - (overlap.get(day) ?? 0));
      const before = merged.days[day] ?? 0;
      merged.days[day] = Math.max(before, guestXp);
      const fresh = guestXp - before;
      const mine = this.sql.exec<{ xp: number }>(`SELECT xp FROM rank_days WHERE day = ?`, day).toArray()[0]?.xp ?? 0;
      const add = Math.max(0, Math.min(fresh, RANKING_DAILY_XP_CAP - mine));
      if (add <= 0) continue;
      this.sql.exec(
        `INSERT INTO rank_days (day, xp) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET xp = xp + excluded.xp`,
        day,
        add,
      );
      // Noon Bangkok of that day: inside the same Bangkok week.
      const week = weekIdOf(Date.parse(`${day}T12:00:00+07:00`));
      const w = byWeek.get(week) ?? { xp: 0, days: {} };
      w.xp += add;
      w.days[day] = add;
      byWeek.set(week, w);
    }
    for (const day of Object.keys(merged.days)) if (day < firstDay) delete merged.days[day];
    this.setMeta(mergedKey, merged);
    // One transfer per board week, also with no XP to add: the guest's row leaves either way.
    for (const week of boardWeeks) {
      this.sql.exec(
        `INSERT INTO rank_outbox (id, week, xp, at, from_user, days) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
        `merge:${r.userId}:${week}:${merged.moves}`,
        week,
        byWeek.get(week)?.xp ?? 0,
        nowMs,
        r.userId,
        JSON.stringify(byWeek.get(week)?.days ?? {}),
      );
    }
  }

  /**
   * After a delta is queued: a backup alarm first (it survives an eviction), then a send in the
   * background, so the attempt's reply does not wait for the board.
   */
  private async sendRankedSoon(nowMs: number) {
    await this.ctx.storage.setAlarm(Math.max(nowMs, Date.now()) + RANK_RETRY_MS);
    this.flushSoon();
  }

  /** Sends what is queued in the background (the alarm, already set, retries a failure). */
  private flushSoon() {
    this.ctx.waitUntil(
      this.flushRanking().catch((e) => console.warn(JSON.stringify({ event: 'ranking_send_failed', tries: 0, error: String(e) }))),
    );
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
    const unitIds = subject.units.map((u) => u.id);
    if (unitIds.length > 0) {
      const placeholders = unitIds.map(() => '?').join(', ');
      for (const row of this.sql
        .exec<{ unit_id: string; best_pct: number; stars: number; attempts: number }>(
          `SELECT unit_id, best_pct, stars, attempts FROM units WHERE unit_id IN (${placeholders})`,
          ...unitIds,
        )
        .toArray()) {
        progress[row.unit_id] = { unitId: row.unit_id, bestPct: row.best_pct, stars: row.stars, attempts: row.attempts };
      }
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
    const totals = read<TotalsRow>(
      `SELECT xp, questions, correct, seconds, attempts, mocks, longest_streak FROM totals WHERE id = 1`,
    )[0] ?? {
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
    for (const u of read<{ unit_id: string; best_pct: number; stars: number; attempts: number }>(
      `SELECT unit_id, best_pct, stars, attempts FROM units`,
    )) {
      units[u.unit_id] = { unitId: u.unit_id, bestPct: u.best_pct, stars: u.stars, attempts: u.attempts };
    }
    const topics = read<{ topic_id: string; subject_id: string; attempts: number; correct: number }>(
      `SELECT topic_id, subject_id, attempts, correct FROM topic_stats`,
    ).map((t) => ({ topicId: t.topic_id, subjectId: t.subject_id, attempts: t.attempts, correct: t.correct }));
    const exam = profile ? getExam(profile.examId) : undefined;
    const recentMocks = read<Omit<AttemptRow, 'answers'>>(
      `SELECT id, kind, exam_id, set_id, started_at, finished_at, day, duration_sec, total, correct, pct, xp, by_subject, by_topic
       FROM attempts WHERE kind = 'mock' ORDER BY finished_at DESC LIMIT 5`,
    ).map(toSummary);
    const streak = computeStreak(days, today);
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
      displayName: this.getMeta<string>('display_name'),
      nickname: nicknameFor(userId),
      updatedAt: nowMs,
    };
  }
}

/** The stored attempt is for the same set as this submission (same kind, exam and set). */
function sameSet(stored: AttemptRow, a: ScoredAttempt): boolean {
  return stored.kind === a.kind && stored.exam_id === a.examId && stored.set_id === a.setId;
}

/** ISO 8601 for the export; a stored time outside the Date range (older data) stays as its number. */
function iso(ms: number): string {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? String(ms) : d.toISOString();
}

function parseStoredAnswers(raw: string): StoredAnswer[] {
  const rows = JSON.parse(raw) as [string, number | null, number, number][];
  return rows.map(([questionId, choice, correct, timeMs]) => ({
    questionId,
    choice,
    correct: correct === 1,
    timeMs,
  }));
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

function toSummary(r: Omit<AttemptRow, 'answers'>): AttemptSummary {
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
