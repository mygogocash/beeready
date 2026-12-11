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
 */
import {
  type AttemptKind,
  type AttemptSummary,
  type Profile,
  type ProgressSummary,
  type RecordAttemptResponse,
  type ScoredAnswer,
  type SubjectScore,
  type TopicScore,
  type UnitProgress,
  bangkokDay,
  computeReadiness,
  computeStreak,
  placementUnlocks,
  starsFor,
} from '@beeready/shared';
import { DurableObject } from 'cloudflare:workers';

import { getExam } from './content';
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
}

const SCHEMA_VERSION = 1;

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
];

export class UserProgress extends DurableObject<Env> {
  /** False until the tables exist. erase() drops every table, so it resets this. */
  private schemaReady = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ensureSchema();
  }

  /** SQL storage, with the tables recreated first if erase() dropped them in this instance. */
  private get sql(): SqlStorage {
    this.ensureSchema();
    return this.ctx.storage.sql;
  }

  private ensureSchema() {
    if (this.schemaReady) return;
    const sql = this.ctx.storage.sql;
    for (const stmt of SCHEMA) sql.exec(stmt);
    sql.exec(
      `INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT (key) DO NOTHING`,
      String(SCHEMA_VERSION),
    );
    this.schemaReady = true;
  }

  // ---- RPC methods -------------------------------------------------------------------------------

  getSummary(userId: string, nowMs: number = Date.now()): ProgressSummary {
    this.setUser(userId);
    return this.summary(userId, nowMs);
  }

  saveProfile(userId: string, profile: Profile, nowMs: number = Date.now()): ProgressSummary {
    this.setUser(userId);
    const prev = this.getMeta<Profile>('profile');
    // Placement unlocks only ever grow, whichever device sent the profile.
    const unlocked = { ...(prev?.unlocked ?? {}) };
    for (const [k, v] of Object.entries(profile.unlocked ?? {})) unlocked[k] = Math.max(unlocked[k] ?? 0, v);
    // A device that never took the placement quiz sends null: keep the stored score.
    const placementPct = profile.placementPct ?? prev?.placementPct ?? null;
    this.setMeta('profile', { ...profile, unlocked, placementPct, updatedAt: nowMs });
    return this.summary(userId, nowMs);
  }

  recordAttempt(userId: string, attempt: ScoredAttempt, nowMs: number = Date.now()): RecordAttemptResponse {
    this.setUser(userId);
    const existing = this.sql.exec<AttemptRow>(`SELECT * FROM attempts WHERE id = ?`, attempt.id).toArray()[0];
    if (existing) return { attempt: toSummary(existing), summary: this.summary(userId, nowMs), duplicate: true };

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
    });
    return { attempt: toSummary(row), summary: this.summary(userId, nowMs), duplicate: false };
  }

  addReport(report: { id: string; questionId: string; reason: string; note: string | null; createdAt: number }): void {
    this.sql.exec(
      `INSERT INTO reports (id, question_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      report.id,
      report.questionId,
      report.reason,
      report.note,
      report.createdAt,
    );
  }

  exportData(): ProgressDump {
    return {
      version: 1,
      profile: this.getMeta<Profile>('profile'),
      attempts: this.sql.exec<AttemptRow>(`SELECT * FROM attempts ORDER BY finished_at`).toArray(),
      reports: this.sql.exec<ReportRow>(`SELECT * FROM reports`).toArray(),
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
          this.applyToDerived(row);
          added += 1;
        }
      }
      for (const r of dump.reports) {
        this.sql.exec(
          `INSERT INTO reports (id, question_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
          r.id,
          r.question_id,
          r.reason,
          r.note,
          r.created_at,
        );
      }
    });
    return { attemptsAdded: added };
  }

  async erase(): Promise<void> {
    await this.ctx.storage.deleteAll();
    // deleteAll() also drops the SQL tables, but this instance stays alive: recreate them on the
    // next call (not now, so an erased guest object holds no storage).
    this.schemaReady = false;
  }

  // ---- internals ---------------------------------------------------------------------------------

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

  /** Adds one attempt to the derived tables (topic stats, days, units). */
  private applyToDerived(r: AttemptRow) {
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

  private summary(userId: string, nowMs: number): ProgressSummary {
    const profile = this.getMeta<Profile>('profile');
    const today = bangkokDay(nowMs);
    const totals = this.sql
      .exec<{ xp: number; questions: number; correct: number; seconds: number; attempts: number; mocks: number }>(
        `SELECT COALESCE(SUM(xp), 0) AS xp, COALESCE(SUM(total), 0) AS questions, COALESCE(SUM(correct), 0) AS correct,
           COALESCE(SUM(duration_sec), 0) AS seconds, COUNT(*) AS attempts,
           COALESCE(SUM(CASE WHEN kind = 'mock' THEN 1 ELSE 0 END), 0) AS mocks
         FROM attempts`,
      )
      .one();
    const days = this.sql.exec<{ day: string }>(`SELECT day FROM days`).toArray().map((d) => d.day);
    const todayRow = this.sql
      .exec<{ questions: number; correct: number; xp: number }>(`SELECT questions, correct, xp FROM days WHERE day = ?`, today)
      .toArray()[0];
    const units: Record<string, UnitProgress> = {};
    for (const u of this.sql
      .exec<{ unit_id: string; best_pct: number; stars: number; attempts: number }>(`SELECT * FROM units`)
      .toArray()) {
      units[u.unit_id] = { unitId: u.unit_id, bestPct: u.best_pct, stars: u.stars, attempts: u.attempts };
    }
    const topics = this.sql
      .exec<{ topic_id: string; subject_id: string; attempts: number; correct: number }>(
        `SELECT topic_id, subject_id, attempts, correct FROM topic_stats`,
      )
      .toArray()
      .map((t) => ({ topicId: t.topic_id, subjectId: t.subject_id, attempts: t.attempts, correct: t.correct }));
    const exam = profile ? getExam(profile.examId) : undefined;
    const recentMocks = this.sql
      .exec<AttemptRow>(`SELECT * FROM attempts WHERE kind = 'mock' ORDER BY finished_at DESC LIMIT 5`)
      .toArray()
      .map(toSummary);
    return {
      userId,
      profile,
      xp: totals.xp,
      streak: computeStreak(days, today),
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
      updatedAt: nowMs,
    };
  }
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
