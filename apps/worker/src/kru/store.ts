/**
 * The ครูผู้ช่วย part of a learner's Durable Object: profile and notebook, calendar marks, lesson
 * reading, and every try at a lesson quiz, practice set or full set.
 *
 * It lives in a UserProgress object of its own, named kruObjectName(userId) (one call,
 * UserProgress.kru()), apart from the ก.พ. object, so no ก.พ. "reset progress" (from this Worker
 * or an older one) can reach it. Account deletion and the purge queue erase both objects, and the
 * tombstone then blocks it. Its tables have their own names (kru_*) and are created on first use.
 */
import { type AnsweredQuestion, type CalendarMark, type KruAttempt, type KruAttemptKind, type KruAttemptState, type KruDataExport, type KruPartId, type KruProfile, type MarkInput, addDays, bangkokDay, parseAttemptStamps } from '@beeready/shared';
import { MAX_SAVED, MAX_USER_MARKS, type KruSavedKind, type ProfileField, parseKruProfile } from '@beeready/shared';

/** One saved item (บันทึกไว้). */
export interface SavedRecord {
  kind: KruSavedKind;
  id: string;
  partId: string;
  subjectId: string;
  savedAt: number;
}

export interface AnalysisSummaryRow {
  partId: KruPartId;
  subjectId: string;
  topicId: string;
  answered: number;
  correct: number;
}

export interface AnalysisSummary {
  windowDays: number | null;
  empty: boolean;
  rows: AnalysisSummaryRow[];
  attempts: KruAttempt[];
}

const KRU_SCHEMA_VERSION = 3;
/** Keep full question snapshots on all open attempts plus the most recent 30 finished attempts (WSEC-19). */
const FINISHED_QUESTION_PAYLOAD_KEEP = 30;
const BLOB_IN_CHUNK = 80;

type QuestionBlobPayload = { v: 1; refs: string[] };

function isQuestionBlobPayload(value: unknown): value is QuestionBlobPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as { v?: unknown; refs?: unknown };
  return v.v === 1 && Array.isArray(v.refs) && v.refs.every((r) => typeof r === 'string');
}

/** Deterministic fast dual-32-bit FNV-1a hex pair for question snapshot deduplication. */
function questionBlobHash(body: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  h1 ^= body.length;
  h1 = Math.imul(h1, 0x01000193) >>> 0;
  h2 ^= h1 >>> 13;
  h2 = Math.imul(h2, 0xc2b2ae35) >>> 0;
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS kru_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS kru_marks (
     id TEXT PRIMARY KEY, day TEXT NOT NULL, type TEXT NOT NULL, lesson_id TEXT, set_id TEXT,
     note TEXT, time TEXT, repeat TEXT NOT NULL, until TEXT, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS kru_reading (lesson_id TEXT PRIMARY KEY, seen TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS kru_attempts (
     id TEXT PRIMARY KEY, kind TEXT NOT NULL, ref_id TEXT NOT NULL, part_id TEXT NOT NULL,
     started_at INTEGER NOT NULL, finished_at INTEGER, total INTEGER NOT NULL,
     correct INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0,
     limit_sec INTEGER, used_sec INTEGER NOT NULL DEFAULT 0,
     question_ids TEXT NOT NULL, state TEXT, result TEXT, pct INTEGER, state_rev INTEGER, page_epoch INTEGER NOT NULL DEFAULT 0, saved_epoch INTEGER NOT NULL DEFAULT 0, questions TEXT, info TEXT, choice_counts TEXT)`,
  `CREATE INDEX IF NOT EXISTS kru_attempts_ref ON kru_attempts (kind, ref_id, started_at)`,
  `CREATE INDEX IF NOT EXISTS kru_attempts_started ON kru_attempts (started_at)`,
  `CREATE INDEX IF NOT EXISTS kru_attempts_finished ON kru_attempts (finished_at)`,
  `CREATE TABLE IF NOT EXISTS kru_attempt_payload (
     attempt_id TEXT PRIMARY KEY, questions TEXT, result TEXT)`,
  `CREATE TABLE IF NOT EXISTS kru_question_blobs (
     hash TEXT PRIMARY KEY, body TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS kru_answers (
     attempt_id TEXT NOT NULL, question_id TEXT NOT NULL, part_id TEXT NOT NULL, subject_id TEXT NOT NULL,
     topic_id TEXT NOT NULL, correct INTEGER NOT NULL, at INTEGER NOT NULL,
     PRIMARY KEY (attempt_id, question_id))`,
  `CREATE INDEX IF NOT EXISTS kru_answers_at ON kru_answers (at)`,
  `CREATE INDEX IF NOT EXISTS kru_answers_question ON kru_answers (question_id)`,
  `CREATE TABLE IF NOT EXISTS kru_mistakes (
     question_id TEXT PRIMARY KEY, part_id TEXT NOT NULL, subject_id TEXT NOT NULL, topic_id TEXT NOT NULL,
     wrong_count INTEGER NOT NULL, last_attempt_id TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS kru_mistakes_part_subject ON kru_mistakes (part_id, subject_id)`,
  `CREATE TABLE IF NOT EXISTS kru_saved (
     kind TEXT NOT NULL, item_id TEXT NOT NULL, part_id TEXT NOT NULL, subject_id TEXT NOT NULL,
     saved_at INTEGER NOT NULL, PRIMARY KEY (kind, item_id))`,
  `CREATE TABLE IF NOT EXISTS kru_days (
     day TEXT PRIMARY KEY, questions INTEGER NOT NULL, sets INTEGER NOT NULL)`,
];

/** Seconds of clock skew allowed when a timed set's state is saved right at the deadline. */
const SAVE_SKEW_SEC = 5;

/** Saved while a set is in progress, so "ทำค้างไว้" resumes where the learner stopped. */
export type AttemptState = KruAttemptState;

/** One scored question of a finished attempt (the review shows these with the answer key). */
export interface ScoredKruAnswer {
  questionId: string;
  partId?: KruPartId;
  subjectId: string;
  topicId: string;
  choice: number | null;
  correct: boolean;
}

export interface MistakeRecord {
  questionId: string;
  partId: KruPartId;
  subjectId: string;
  topicId: string;
  wrongCount: number;
  updatedAt: number;
}

export interface StoredAttempt extends KruAttempt {
  questionIds: string[];
  state: AttemptState | null;
  /** The page now running this attempt (see openPage); saves from earlier pages are refused. */
  pageEpoch: number;
  /** The page whose save the stored state is (0: none yet). */
  savedEpoch: number;
  /** The save number of that page's last stored save. */
  savedSeq: number;
  answers: ScoredKruAnswer[] | null;
  /**
   * The questions as they were when the attempt started (with their answers; never sent to the
   * page as they are): resume, scoring and review use these, so a later content change (a
   * question replaced or its choices reordered) never breaks or rescores an attempt. null: an
   * attempt from before they were kept, which falls back to the current content.
   */
  questions: unknown[] | null;
  /** The set (or lesson) as it was at the start, so results stay readable once it leaves the catalog. */
  info: { title?: string } | null;
}

/** Which saved state a page started from: the page that saved it and that save's number. */
export interface SnapshotRef {
  epoch: number;
  seq: number;
}

/** The state stored now, sent to a page whose takeover would lose a save made after it opened. */
export interface Snapshot extends SnapshotRef {
  state: AttemptState | null;
}

function sameSnapshot(base: SnapshotRef | null | undefined, epoch: number, seq: number): boolean {
  return !!base && base.epoch === epoch && base.seq === seq;
}

function snapshotOf(a: StoredAttempt, seq: number): Snapshot {
  return { epoch: a.savedEpoch, seq, state: a.state };
}

function choiceCountsOf(questionIds: string[], questions?: unknown[]): number[] | null {
  if (!questions || questions.length === 0) return null;
  const byId = new Map<string, number>();
  for (const raw of questions) {
    const q = raw as { id?: unknown; choices?: unknown };
    if (typeof q?.id === 'string' && Array.isArray(q.choices)) byId.set(q.id, q.choices.length);
  }
  const counts: number[] = [];
  for (const id of questionIds) {
    const n = byId.get(id);
    if (n === undefined) return null;
    counts.push(n);
  }
  return counts;
}

type AttemptRow = {
  id: string;
  kind: string;
  ref_id: string;
  part_id: string;
  started_at: number;
  finished_at: number | null;
  total: number;
  correct: number;
  answered: number;
  limit_sec: number | null;
  used_sec: number;
  question_ids: string;
  state: string | null;
  result: string | null;
  pct: number | null;
  page_epoch?: number | null;
  saved_epoch?: number | null;
  state_rev?: number | null;
  questions?: string | null;
  info?: string | null;
  choice_counts?: string | null;
};

type MarkRow = {
  id: string;
  day: string;
  type: string;
  lesson_id: string | null;
  set_id: string | null;
  note: string | null;
  time: string | null;
  repeat: string;
  until: string | null;
};

type MistakeRow = {
  question_id: string;
  part_id: string;
  subject_id: string;
  topic_id: string;
  wrong_count: number;
  updated_at: number;
};

/** Answer rows older than this are dropped when a set finishes (the analysis looks back 7 days). */
const ANSWER_KEEP_MS = 400 * 86_400_000;

function toAttempt(r: AttemptRow, questionsOverride?: unknown[] | null): StoredAttempt {
  const info = r.info ? (JSON.parse(r.info) as { title?: unknown }) : null;
  const title = typeof info?.title === 'string' ? info.title : undefined;
  return {
    id: r.id,
    kind: r.kind as KruAttemptKind,
    refId: r.ref_id,
    partId: r.part_id as KruPartId,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    total: r.total,
    correct: r.correct,
    answered: r.answered,
    limitSec: r.limit_sec,
    usedSec: r.used_sec,
    pct: r.pct,
    questionIds: JSON.parse(r.question_ids) as string[],
    state: r.state ? (JSON.parse(r.state) as AttemptState) : null,
    pageEpoch: r.page_epoch ?? 0,
    savedEpoch: r.saved_epoch ?? 0,
    savedSeq: r.state_rev ?? 0,
    answers: r.result ? (JSON.parse(r.result) as ScoredKruAnswer[]) : null,
    questions:
      questionsOverride !== undefined
        ? questionsOverride
        : r.questions
          ? (JSON.parse(r.questions) as unknown[])
          : null,
    ...(title !== undefined ? { title } : {}),
    info: info as { title?: string } | null,
  };
}

function toMark(r: MarkRow): CalendarMark {
  const m: CalendarMark = { id: r.id, source: 'user', day: r.day, type: r.type as CalendarMark['type'], repeat: r.repeat as CalendarMark['repeat'] };
  if (r.lesson_id) m.lessonId = r.lesson_id;
  if (r.set_id) m.setId = r.set_id;
  if (r.note) m.note = r.note;
  if (r.time) m.time = r.time;
  if (r.until) m.until = r.until;
  return m;
}

export class KruStore {
  constructor(
    private readonly sql: SqlStorage,
    private readonly transaction: <T>(fn: () => T) => T,
  ) {
    // Cloudflare DO SQLite authorizer blocks PRAGMA user_version; use a zero-write kru_meta check instead.
    const hasMeta = sql.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kru_meta'`).toArray().length > 0;
    const metaRow = hasMeta
      ? sql.exec<{ value: string }>(`SELECT value FROM kru_meta WHERE key = 'schema_version'`).toArray()[0]
      : undefined;
    if (!metaRow || Number(metaRow.value) !== KRU_SCHEMA_VERSION) {
      this.transaction(() => {
        for (const stmt of SCHEMA) sql.exec(stmt);
        // Objects created before newer columns existed.
        const attemptCols = new Set(sql.exec<{ name: string }>(`PRAGMA table_info(kru_attempts)`).toArray().map((c) => c.name));
        if (!attemptCols.has('pct')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN pct INTEGER`);
        if (!attemptCols.has('state_rev')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN state_rev INTEGER`);
        if (!attemptCols.has('page_epoch')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN page_epoch INTEGER NOT NULL DEFAULT 0`);
        if (!attemptCols.has('saved_epoch')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN saved_epoch INTEGER NOT NULL DEFAULT 0`);
        if (!attemptCols.has('questions')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN questions TEXT`);
        if (!attemptCols.has('info')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN info TEXT`);
        if (!attemptCols.has('choice_counts')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN choice_counts TEXT`);
        sql.exec(
          `INSERT INTO kru_meta (key, value) VALUES ('schema_version', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
          String(KRU_SCHEMA_VERSION),
        );
      });
    }
  }

  private meta(key: string): string | null {
    return this.sql.exec<{ value: string }>(`SELECT value FROM kru_meta WHERE key = ?`, key).toArray()[0]?.value ?? null;
  }

  private setMeta(key: string, value: string) {
    this.sql.exec(`INSERT INTO kru_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, key, value);
  }

  // ---- profile ------------------------------------------------------------------------------------

  getProfile(): KruProfile | null {
    const v = this.meta('profile');
    return v ? (JSON.parse(v) as KruProfile) : null;
  }

  /** Saves the profile. The first save is when the learner joins: the free trial counts from it. */
  /**
   * Saves a whole profile. With `ifAbsent` (register step 1) it only creates one: a profile already
   * there (another tab finished joining, or a retry after a lost answer) is kept and returned.
   */
  putProfile(input: { profile: KruProfile; now: number; today: string; ifAbsent?: boolean }): KruProfile {
    return this.transaction(() => {
      if (input.ifAbsent) {
        const stored = this.getProfile();
        if (stored) return stored;
      }
      this.join(input.now, input.today);
      this.setMeta('profile', JSON.stringify(input.profile));
      return input.profile;
    });
  }

  /**
   * Changes only the fields in `patch` on top of the stored profile, checked like a full save, in
   * one transaction (two partial saves at the same time both keep their fields).
   */
  patchProfile(input: { patch: Record<string, unknown>; now: number; today: string }):
    | { ok: true; profile: KruProfile }
    | { ok: false; errors: Partial<Record<ProfileField, string>> } {
    return this.transaction(() => {
      const stored = this.getProfile();
      // A notebook patch changes only the fields it names: the others keep the stored text.
      const merged: Record<string, unknown> = { ...(stored ?? {}), ...input.patch };
      const nb = input.patch.notebook;
      if (nb && typeof nb === 'object' && !Array.isArray(nb)) merged.notebook = { ...(stored?.notebook ?? {}), ...(nb as Record<string, unknown>) };
      const parsed = parseKruProfile(merged, input.today);
      if (!parsed.ok) return parsed;
      this.join(input.now, input.today);
      this.setMeta('profile', JSON.stringify(parsed.profile));
      return { ok: true as const, profile: parsed.profile };
    });
  }

  /** Joining (the first profile save) starts the trial and anchors the suggested study plan. */
  private join(now: number, today: string) {
    if (!this.meta('enrolled_at')) this.setMeta('enrolled_at', String(now));
    if (!this.meta('plan_start')) this.setMeta('plan_start', today);
  }

  /** The profile and the joining date in one call (GET /me needs both: one trip to the store, not two). */
  profileAndEnrolled(): { profile: KruProfile | null; enrolledAt: number | null } {
    return { profile: this.getProfile(), enrolledAt: this.enrolledAt() };
  }

  /** When the learner joined (first profile save), or null before that. */
  enrolledAt(): number | null {
    const v = this.meta('enrolled_at');
    return v ? Number(v) : null;
  }

  /**
   * The day the suggested plan starts: the day the learner joined, so it does not shift daily. A
   * read only (a calendar read stores nothing); before joining the plan simply starts today.
   */
  planStart(today: string): string {
    return this.meta('plan_start') ?? today;
  }

  // ---- calendar -----------------------------------------------------------------------------------

  listMarks(): CalendarMark[] {
    return this.sql.exec<MarkRow>(`SELECT * FROM kru_marks ORDER BY day, time`).toArray().map(toMark);
  }

  addMark(input: { id: string; mark: MarkInput; now: number }): CalendarMark | 'too_many' {
    // A retry of an add already stored (its answer lost): that mark, not a second one.
    const known = this.getMark(input.id);
    if (known) return known;
    const count = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM kru_marks`).one().n;
    if (count >= MAX_USER_MARKS) return 'too_many';
    const m = input.mark;
    this.sql.exec(
      `INSERT INTO kru_marks (id, day, type, lesson_id, set_id, note, time, repeat, until, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      input.id,
      m.day,
      m.type,
      m.lessonId ?? null,
      m.setId ?? null,
      m.note ?? null,
      m.time ?? null,
      m.repeat,
      m.until ?? null,
      input.now,
    );
    return this.getMark(input.id)!;
  }

  getMark(id: string): CalendarMark | null {
    const r = this.sql.exec<MarkRow>(`SELECT * FROM kru_marks WHERE id = ?`, id).toArray()[0];
    return r ? toMark(r) : null;
  }

  updateMark(input: { id: string; mark: MarkInput }): CalendarMark | null {
    const m = input.mark;
    const cursor = this.sql.exec(
      `UPDATE kru_marks SET day = ?, type = ?, lesson_id = ?, set_id = ?, note = ?, time = ?, repeat = ?, until = ? WHERE id = ?`,
      m.day,
      m.type,
      m.lessonId ?? null,
      m.setId ?? null,
      m.note ?? null,
      m.time ?? null,
      m.repeat,
      m.until ?? null,
      input.id,
    );
    cursor.toArray();
    return cursor.rowsWritten ? this.getMark(input.id) : null;
  }

  deleteMark(id: string): boolean {
    const cursor = this.sql.exec(`DELETE FROM kru_marks WHERE id = ?`, id);
    cursor.toArray();
    return cursor.rowsWritten > 0;
  }

  // ---- lessons ------------------------------------------------------------------------------------

  getReading(lessonId: string): string[] {
    const r = this.sql.exec<{ seen: string }>(`SELECT seen FROM kru_reading WHERE lesson_id = ?`, lessonId).toArray()[0];
    return r ? (JSON.parse(r.seen) as string[]) : [];
  }

  /** Adds sections to what was seen (never removes: scrolling back up keeps the progress). */
  addReading(input: { lessonId: string; seen: string[]; now: number }): string[] {
    const seen = [...new Set([...this.getReading(input.lessonId), ...input.seen])].slice(0, 50);
    this.sql.exec(
      `INSERT INTO kru_reading (lesson_id, seen, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (lesson_id) DO UPDATE SET seen = excluded.seen, updated_at = excluded.updated_at`,
      input.lessonId,
      JSON.stringify(seen),
      input.now,
    );
    return seen;
  }

  // ---- attempts -----------------------------------------------------------------------------------

  private storeQuestionPayload(questions: unknown[]): string {
    const refs: string[] = [];
    for (const q of questions) {
      const body = JSON.stringify(q);
      const base = questionBlobHash(body);
      let hash = base;
      for (let probe = 0; ; probe++) {
        const res = this.sql.exec(
          `INSERT INTO kru_question_blobs (hash, body) VALUES (?, ?) ON CONFLICT (hash) DO NOTHING`,
          hash,
          body,
        );
        res.toArray();
        if (res.rowsWritten > 0) break;
        const existing = this.sql
          .exec<{ body: string }>(`SELECT body FROM kru_question_blobs WHERE hash = ?`, hash)
          .toArray()[0];
        if (existing?.body === body) break;
        hash = `${base}-${probe + 1}`;
      }
      refs.push(hash);
    }
    return JSON.stringify({ v: 1, refs } satisfies QuestionBlobPayload);
  }

  private decodeQuestionPayload(raw: string | null | undefined): unknown[] | null {
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed;
    if (!isQuestionBlobPayload(parsed)) return null;
    if (parsed.refs.length === 0) return [];
    const unique = [...new Set(parsed.refs)];
    const byHash = new Map<string, unknown>();
    for (let i = 0; i < unique.length; i += BLOB_IN_CHUNK) {
      const chunk = unique.slice(i, i + BLOB_IN_CHUNK);
      const ph = chunk.map(() => '?').join(',');
      const rows = this.sql
        .exec<{ hash: string; body: string }>(
          `SELECT hash, body FROM kru_question_blobs WHERE hash IN (${ph})`,
          ...chunk,
        )
        .toArray();
      for (const r of rows) byHash.set(r.hash, JSON.parse(r.body) as unknown);
    }
    const out: unknown[] = [];
    for (const ref of parsed.refs) {
      if (!byHash.has(ref)) return null;
      out.push(byHash.get(ref));
    }
    return out;
  }

  private gcQuestionBlobs(): void {
    const kept = new Set<string>();
    const rows = this.sql
      .exec<{ questions: string }>(
        `SELECT questions FROM kru_attempt_payload WHERE questions IS NOT NULL
         UNION ALL
         SELECT questions FROM kru_attempts WHERE questions IS NOT NULL`,
      )
      .toArray();
    for (const r of rows) {
      if (!r.questions.startsWith('{')) continue;
      try {
        const parsed = JSON.parse(r.questions) as unknown;
        if (isQuestionBlobPayload(parsed)) {
          for (const ref of parsed.refs) kept.add(ref);
        }
      } catch {
        // Ignore malformed legacy payload rows.
      }
    }
    const existing = this.sql.exec<{ hash: string }>(`SELECT hash FROM kru_question_blobs`).toArray();
    const toDelete: string[] = [];
    for (const { hash } of existing) {
      if (!kept.has(hash)) toDelete.push(hash);
    }
    for (let i = 0; i < toDelete.length; i += BLOB_IN_CHUNK) {
      const chunk = toDelete.slice(i, i + BLOB_IN_CHUNK);
      const ph = chunk.map(() => '?').join(',');
      this.sql.exec(`DELETE FROM kru_question_blobs WHERE hash IN (${ph})`, ...chunk);
    }
  }

  startAttempt(input: {
    id: string;
    kind: KruAttemptKind;
    refId: string;
    partId: KruPartId;
    questionIds: string[];
    questions?: unknown[];
    info?: unknown;
    limitSec: number | null;
    now: number;
  }): StoredAttempt {
    const counts = choiceCountsOf(input.questionIds, input.questions);
    this.transaction(() => {
      const insert = this.sql.exec(
        `INSERT INTO kru_attempts (id, kind, ref_id, part_id, started_at, total, limit_sec, question_ids, questions, info, choice_counts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?) ON CONFLICT (id) DO NOTHING`,
        input.id,
        input.kind,
        input.refId,
        input.partId,
        input.now,
        input.questionIds.length,
        input.limitSec,
        JSON.stringify(input.questionIds),
        input.info ? JSON.stringify(input.info) : null,
        counts ? JSON.stringify(counts) : null,
      );
      insert.toArray();
      if (insert.rowsWritten > 0 && input.questions !== undefined) {
        const questionsJson = this.storeQuestionPayload(input.questions);
        this.sql.exec(
          `INSERT INTO kru_attempt_payload (attempt_id, questions, result) VALUES (?, ?, NULL)
           ON CONFLICT (attempt_id) DO UPDATE SET questions = excluded.questions`,
          input.id,
          questionsJson,
        );
      }
    });
    return this.getAttempt(input.id)!;
  }

  getAttempt(id: string): StoredAttempt | null {
    const r = this.sql
      .exec<AttemptRow>(
        `SELECT a.id, a.kind, a.ref_id, a.part_id, a.started_at, a.finished_at, a.total, a.correct, a.answered,
           a.limit_sec, a.used_sec, a.question_ids, a.state, COALESCE(p.result, a.result) AS result, a.pct,
           a.page_epoch, a.saved_epoch, a.state_rev, COALESCE(p.questions, a.questions) AS questions, a.info, a.choice_counts
         FROM kru_attempts a
         LEFT JOIN kru_attempt_payload p ON p.attempt_id = a.id
         WHERE a.id = ?`,
        id,
      )
      .toArray()[0];
    return r ? toAttempt(r, this.decodeQuestionPayload(r.questions)) : null;
  }

  /** The newest unfinished attempt of a set, to resume it. */
  openAttempt(input: { kind: KruAttemptKind; refId: string }): StoredAttempt | null {
    const r = this.sql
      .exec<AttemptRow>(
        `SELECT a.id, a.kind, a.ref_id, a.part_id, a.started_at, a.finished_at, a.total, a.correct, a.answered,
           a.limit_sec, a.used_sec, a.question_ids, a.state, NULL AS result, a.pct, a.state_rev, a.page_epoch, a.saved_epoch,
           COALESCE(p.questions, a.questions) AS questions, a.info, a.choice_counts
         FROM kru_attempts a
         LEFT JOIN kru_attempt_payload p ON p.attempt_id = a.id
         WHERE a.kind = ? AND a.ref_id = ? AND a.finished_at IS NULL ORDER BY a.started_at DESC LIMIT 1`,
        input.kind,
        input.refId,
      )
      .toArray()[0];
    return r ? toAttempt(r, this.decodeQuestionPayload(r.questions)) : null;
  }

  /**
   * Starts a set, or resumes its unfinished attempt, in one step (so two starts at once cannot make
   * two attempts). With `discardId` ("เริ่มใหม่" over a "ทำค้างไว้" one) only that attempt is dropped:
   * if a newer unfinished attempt exists, a stale restart resumes it instead of deleting it.
   */
  startSet(input: {
    id: string;
    kind?: KruAttemptKind;
    refId: string;
    partId: KruPartId;
    questionIds: string[];
    questions?: unknown[];
    info?: unknown;
    limitSec: number | null;
    now: number;
    discardId?: string | null;
  }): { attempt: StoredAttempt; resumed: boolean } {
    const kind = input.kind ?? 'set';
    return this.transaction(() => {
      const open = this.openAttempt({ kind, refId: input.refId });
      const resumed = !!open && (!input.discardId || open.id !== input.discardId);
      if (open && !resumed) {
        const del = this.sql.exec(`DELETE FROM kru_attempts WHERE id = ? AND finished_at IS NULL`, open.id);
        del.toArray();
        if (del.rowsWritten > 0) {
          this.sql.exec(`DELETE FROM kru_attempt_payload WHERE attempt_id = ?`, open.id);
          this.gcQuestionBlobs();
        }
      }
      const attempt = resumed ? open! : this.startAttempt({ ...input, kind });
      // The start gets a page number of its own, as an open does (see openPage): the number it
      // answers with is never that of a page already running the attempt, so it can't save or
      // submit as that page.
      const epoch = attempt.pageEpoch + 1;
      this.sql.exec(`UPDATE kru_attempts SET page_epoch = ? WHERE id = ?`, epoch, attempt.id);
      return { attempt: { ...attempt, pageEpoch: epoch }, resumed };
    });
  }

  /**
   * A page opens this unfinished attempt to run it (start, resume, reload, another device): it
   * gets the next page number, and from then on only that page's saves count. Ordering comes from
   * the server, not from device clocks. Returns the page number, or null when not open.
   */
  openPage(id: string): { attempt: StoredAttempt; epoch: number } | null {
    return this.transaction(() => {
      const a = this.getAttempt(id);
      if (!a || a.finishedAt !== null) return null;
      const epoch = a.pageEpoch + 1;
      // state_rev stays the save number of the page that saved last (saved_epoch).
      this.sql.exec(`UPDATE kru_attempts SET page_epoch = ? WHERE id = ?`, epoch, id);
      return { attempt: { ...a, pageEpoch: epoch }, epoch };
    });
  }

  /**
   * Saves the state of an unfinished set. A timed set takes no new answers after its deadline, so
   * the state a late submit falls back to holds only answers given in time. With a page (epoch)
   * and its save number (seq), a save from a page older than the last page that saved, or one that
   * arrives after a later save of the same page, is refused ('stale') and changes nothing.
   * A newer page takes over at its first save, not when it opens: if its open answer was lost (it
   * never got the attempt), the page before it can still save and submit.
   */
  saveState(input: {
    id: string;
    state: AttemptState;
    now: number;
    epoch?: number | null;
    seq?: number | null;
    /** The saved state this page started from (savedEpoch and savedSeq when it opened). */
    base?: SnapshotRef | null;
  }): 'saved' | 'not_found' | 'finished' | 'time_up' | 'stale' | { conflict: Snapshot } {
    return this.transaction(() => {
      const row = this.sql
        .exec<{
          finished_at: number | null;
          started_at: number;
          limit_sec: number | null;
          page_epoch: number | null;
          saved_epoch: number | null;
          state_rev: number | null;
          state: string | null;
        }>(
          `SELECT finished_at, started_at, limit_sec, page_epoch, saved_epoch, state_rev, state FROM kru_attempts WHERE id = ?`,
          input.id,
        )
        .toArray()[0];
      if (!row) return 'not_found';
      if (row.finished_at !== null) return 'finished';
      return this.writeStateRow(row, input);
    });
  }

  /**
   * 1-RPC validated autosave: checks lifecycle, trial/part access, choice indices against compact
   * `choice_counts` (falling back to pinned questions when legacy rows lack `choice_counts`),
   * and saves state atomically. Returns `'need_book'` only for legacy unpinned attempts without
   * `choice_counts` or `questions` so the route can fall back cleanly.
   */
  saveStateValidated(input: {
    id: string;
    state: unknown;
    now: number;
    epoch?: number | null;
    seq?: number | null;
    base?: SnapshotRef | null;
    hasAccess: boolean;
    isPaid: boolean;
    paidOnlyParts?: string[];
    allowedParts?: string[];
    subjectParts?: Record<string, string>;
  }): 'saved' | 'not_found' | 'finished' | 'trial_ended' | 'paid_only' | 'invalid_state' | 'time_up' | 'stale' | 'need_book' | { conflict: Snapshot } {
    return this.transaction(() => {
      const row = this.sql
        .exec<{
          kind: string;
          part_id: string;
          finished_at: number | null;
          started_at: number;
          limit_sec: number | null;
          page_epoch: number | null;
          saved_epoch: number | null;
          state_rev: number | null;
          state: string | null;
          question_ids: string;
          choice_counts: string | null;
        }>(
          `SELECT kind, part_id, finished_at, started_at, limit_sec, page_epoch, saved_epoch, state_rev, state, question_ids, choice_counts
           FROM kru_attempts WHERE id = ?`,
          input.id,
        )
        .toArray()[0];
      if (!row || (row.kind !== 'set' && row.kind !== 'mistakes' && row.kind !== 'daily')) return 'not_found';
      if (row.finished_at !== null) return 'finished';
      if (!input.hasAccess) return 'trial_ended';
      if (!input.isPaid && input.paidOnlyParts?.includes(row.part_id)) return 'paid_only';

      const questionIds = JSON.parse(row.question_ids) as string[];
      const ids = new Set(questionIds);
      const s = input.state as Partial<AttemptState> | null | undefined;
      const shapeOk = !!s && typeof s === 'object' && typeof s.answers === 'object' && s.answers !== null && !Array.isArray(s.answers) && Array.isArray(s.flagged) && Number.isInteger(s.current);

      let maxChoices: Map<string, number> | null = null;
      const loadPayloadQuestions = (): unknown[] | null => {
        const pRow = this.sql
          .exec<{ questions: string | null }>(
            `SELECT COALESCE(p.questions, a.questions) AS questions
             FROM kru_attempts a
             LEFT JOIN kru_attempt_payload p ON p.attempt_id = a.id
             WHERE a.id = ?`,
            input.id,
          )
          .toArray()[0];
        return this.decodeQuestionPayload(pRow?.questions);
      };

      let pinnedQuestions: unknown[] | null | undefined;
      const getPinned = () => {
        if (pinnedQuestions === undefined) pinnedQuestions = loadPayloadQuestions();
        return pinnedQuestions;
      };

      if (!input.isPaid && input.allowedParts) {
        const allowedSet = new Set(input.allowedParts);
        const qs = getPinned();
        if (!qs) return 'need_book';
        const qById = new Map<string, { subjectId?: unknown; choices?: unknown }>();
        for (const raw of qs) {
          const q = raw as { id?: unknown; subjectId?: unknown; choices?: unknown };
          if (typeof q?.id === 'string') qById.set(q.id, q);
        }
        const subjectParts = input.subjectParts ?? {};
        for (const qid of questionIds) {
          const q = qById.get(qid);
          if (!q) return 'need_book';
          const sid = typeof q.subjectId === 'string' ? q.subjectId : undefined;
          const part = sid ? subjectParts[sid] : undefined;
          if (!part || !allowedSet.has(part)) return 'paid_only';
        }
        maxChoices = new Map<string, number>();
        for (const qid of questionIds) {
          const q = qById.get(qid);
          if (Array.isArray(q?.choices)) maxChoices.set(qid, q.choices.length);
        }
      }

      if (!shapeOk) return 'invalid_state';

      if (!maxChoices) {
        if (row.choice_counts) {
          const parsedCounts = JSON.parse(row.choice_counts) as unknown;
          if (Array.isArray(parsedCounts) && parsedCounts.length === questionIds.length) {
            maxChoices = new Map<string, number>();
            for (let i = 0; i < questionIds.length; i++) {
              const n = parsedCounts[i];
              if (typeof n !== 'number' || !Number.isInteger(n)) {
                maxChoices = null;
                break;
              }
              maxChoices.set(questionIds[i]!, n);
            }
          }
        }
        if (!maxChoices) {
          const qs = getPinned();
          if (!qs) return 'need_book';
          maxChoices = new Map<string, number>();
          for (const raw of qs) {
            const q = raw as { id?: unknown; choices?: unknown };
            if (typeof q?.id === 'string' && Array.isArray(q.choices)) maxChoices.set(q.id, q.choices.length);
          }
        }
      }

      const answers: Record<string, number | null> = {};
      for (const [k, v] of Object.entries(s.answers!)) {
        if (!ids.has(k)) return 'invalid_state';
        const limit = maxChoices.get(k);
        if (limit === undefined) return 'need_book';
        if (!(v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < limit))) return 'invalid_state';
        answers[k] = v;
      }
      const flagged = s.flagged!.filter((f): f is string => typeof f === 'string' && ids.has(f));
      const at = parseAttemptStamps(s.at, ids);
      if (!at) return 'invalid_state';
      const current = questionIds.length > 0 ? Math.max(0, Math.min(questionIds.length - 1, s.current!)) : 0;

      return this.writeStateRow(row, {
        id: input.id,
        state: { answers, flagged, current, at },
        now: input.now,
        epoch: input.epoch,
        seq: input.seq,
        base: input.base,
      });
    });
  }

  private writeStateRow(
    row: {
      finished_at: number | null;
      started_at: number;
      limit_sec: number | null;
      page_epoch: number | null;
      saved_epoch: number | null;
      state_rev: number | null;
      state: string | null;
    },
    input: {
      id: string;
      state: AttemptState;
      now: number;
      epoch?: number | null;
      seq?: number | null;
      base?: SnapshotRef | null;
    },
  ): 'saved' | 'time_up' | 'stale' | { conflict: Snapshot } {
    if (row.limit_sec !== null && input.now > row.started_at + (row.limit_sec + SAVE_SKEW_SEC) * 1000) return 'time_up';
    const pageEpoch = row.page_epoch ?? 0;
    const savedEpoch = row.saved_epoch ?? 0;
    const lastSeq = row.state_rev ?? 0;
    // Page and save numbers start at 1 (0 means "nothing saved"): a save numbered 0 could name two
    // different states, and no page is ever given epoch 0.
    const ordered = Number.isInteger(input.epoch) && Number.isInteger(input.seq);
    if (ordered && (input.seq! < 1 || input.epoch! < 1)) return 'stale';
    // Once a page owns the attempt, every save must say which page and which save it is.
    if (!ordered && pageEpoch > 0) return 'stale';
    if (ordered) {
      if (input.epoch! > pageEpoch || input.epoch! < savedEpoch) return 'stale';
      // A newer page taking over: only from the saved state it was given. If the page before
      // saved since (after this one opened), its answers would be lost: send the page the state
      // now stored, to merge its own changes into, instead.
      if (input.epoch! > savedEpoch && !sameSnapshot(input.base, savedEpoch, lastSeq)) {
        return {
          conflict: {
            epoch: savedEpoch,
            seq: lastSeq,
            state: row.state ? (JSON.parse(row.state) as AttemptState) : null,
          },
        };
      }
      if (input.epoch === savedEpoch) {
        if (input.seq! < lastSeq) return 'stale';
        if (input.seq === lastSeq && lastSeq > 0) return 'saved'; // the same save again (a retry): already stored
      }
    }
    this.sql.exec(
      `UPDATE kru_attempts SET state = ?, state_rev = COALESCE(?, state_rev), saved_epoch = COALESCE(?, saved_epoch) WHERE id = ?`,
      JSON.stringify(input.state),
      ordered ? input.seq! : null,
      ordered ? input.epoch! : null,
      input.id,
    );
    return 'saved';
  }

  private earlierAttempts(kind: KruAttemptKind, refId: string, excludeId: string, finishedAt: number): KruAttempt[] {
    return this.sql
      .exec<AttemptRow>(
        `SELECT id, kind, ref_id, part_id, started_at, finished_at, total, correct, answered, limit_sec, used_sec, pct,
           info, '[]' AS question_ids, NULL AS state, NULL AS result
         FROM kru_attempts
         WHERE kind = ? AND ref_id = ? AND finished_at IS NOT NULL AND id != ? AND finished_at <= ?
         ORDER BY started_at`,
        kind,
        refId,
        excludeId,
        finishedAt,
      )
      .toArray()
      .map((r) => {
        const { questionIds: _q, state: _s, answers: _a, questions: _k, info: _i, ...summary } = toAttempt(r);
        return summary;
      });
  }

  /** Stores the score of a finished attempt and its answers (for the analysis), once. */
  finishAttempt(input: {
    id: string;
    answers: ScoredKruAnswer[];
    partId: KruPartId;
    usedSec: number;
    now: number;
    pct: number;
    /** The page sending it (sets): refused when another page has opened the attempt since. */
    epoch?: number | null;
    base?: SnapshotRef | null;
    /**
     * A late submit scored from the saved state instead of the answers sent: the saved state it
     * read. If a save landed since, nothing is stored and 'changed' asks to score it again.
     */
    fallback?: SnapshotRef | null;
  }): (StoredAttempt & { earlier?: KruAttempt[] }) | 'stale' | 'changed' | { conflict: Snapshot } | null {
    return this.transaction(() => {
      if (input.fallback) {
        const a = this.getAttempt(input.id);
        if (a && a.finishedAt === null && !sameSnapshot(input.fallback, a.savedEpoch, a.savedSeq)) return 'changed';
      }
      const done = this.finishIn({ ...input, fromSaved: !!input.fallback });
      if (!done || typeof done === 'string' || 'conflict' in done) return done;
      const earlier = this.earlierAttempts(done.kind, done.refId, done.id, done.finishedAt ?? input.now);
      return { ...done, earlier };
    });
  }

  /**
   * A lesson quiz, made and finished in one transaction (never left unfinished). `id` comes from
   * the page and stays the same when it sends the same answers again: a retry after a lost answer
   * returns the attempt already recorded instead of counting the answers twice.
   */
  recordQuiz(input: { id: string; refId: string; partId: KruPartId; questionIds: string[]; questions?: unknown[]; answers: ScoredKruAnswer[]; now: number; pct: number }): StoredAttempt | null {
    return this.transaction(() => {
      const existing = this.getAttempt(input.id);
      if (existing) return existing.kind === 'quiz' && existing.refId === input.refId ? existing : null;
      this.startAttempt({ id: input.id, kind: 'quiz', refId: input.refId, partId: input.partId, questionIds: input.questionIds, questions: input.questions, limitSec: null, now: input.now });
      const done = this.finishIn({ id: input.id, answers: input.answers, partId: input.partId, usedSec: 0, now: input.now, pct: input.pct });
      return done && typeof done === 'object' && 'conflict' in done ? null : done === 'stale' ? null : done;
    });
  }

  private finishIn(input: {
    id: string;
    answers: ScoredKruAnswer[];
    partId: KruPartId;
    usedSec: number;
    now: number;
    pct: number;
    epoch?: number | null;
    base?: SnapshotRef | null;
    /** Scored from the saved state just checked (a late submit): there is no unsaved state to lose. */
    fromSaved?: boolean;
  }): StoredAttempt | 'stale' | { conflict: Snapshot } | null {
    {
      const current = this.getAttempt(input.id);
      if (!current) return null;
      if (current.finishedAt !== null) return current;
      // Once a page has opened the attempt, only a page no older than the last one that saved may
      // finish it (a newer page takes over at its first save; opening alone fences nobody, since
      // the open response can be lost). A submit without an epoch, e.g. from
      // a page loaded before epochs existed, is refused too. Before that, any submit may.
      if (current.pageEpoch > 0) {
        const e = input.epoch;
        if (typeof e !== 'number' || e < 1 || e > current.pageEpoch || e < current.savedEpoch) return 'stale';
        // A newer page sending before its first save takes over too: only from the state it was given.
        if (!input.fromSaved && e > current.savedEpoch && !sameSnapshot(input.base, current.savedEpoch, current.savedSeq)) {
          return { conflict: snapshotOf(current, current.savedSeq) };
        }
      } else if (typeof input.epoch === 'number' && input.epoch !== 0) return 'stale';
      const correct = input.answers.filter((a) => a.correct).length;
      const answered = input.answers.filter((a) => a.choice !== null).length;
      this.sql.exec(
        `UPDATE kru_attempts SET finished_at = ?, correct = ?, answered = ?, used_sec = ?, result = NULL, pct = ?, state = NULL WHERE id = ?`,
        input.now,
        correct,
        answered,
        input.usedSec,
        input.pct,
        input.id,
      );
      this.sql.exec(
        `INSERT INTO kru_attempt_payload (attempt_id, questions, result) VALUES (?, NULL, ?)
         ON CONFLICT (attempt_id) DO UPDATE SET result = excluded.result`,
        input.id,
        JSON.stringify(input.answers),
      );
      // The analysis counts answered questions only: a skipped one stays in the score and the review.
      // The mistake notebook keeps every wrong or skipped question; 1 correct answer removes it.
      for (const a of input.answers) {
        const answerPartId = a.partId ?? input.partId;
        if (a.correct) {
          this.sql.exec(`DELETE FROM kru_mistakes WHERE question_id = ?`, a.questionId);
        } else {
          this.sql.exec(
            `INSERT INTO kru_mistakes (question_id, part_id, subject_id, topic_id, wrong_count, last_attempt_id, updated_at)
             VALUES (?, ?, ?, ?, 1, ?, ?)
             ON CONFLICT (question_id) DO UPDATE SET
               part_id = excluded.part_id,
               subject_id = excluded.subject_id,
               topic_id = excluded.topic_id,
               wrong_count = kru_mistakes.wrong_count + 1,
               last_attempt_id = excluded.last_attempt_id,
               updated_at = excluded.updated_at`,
            a.questionId,
            answerPartId,
            a.subjectId,
            a.topicId,
            input.id,
            input.now,
          );
        }
        if (a.choice === null) continue;
        this.sql.exec(
          `INSERT INTO kru_answers (attempt_id, question_id, part_id, subject_id, topic_id, correct, at)
           VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
          input.id,
          a.questionId,
          answerPartId,
          a.subjectId,
          a.topicId,
          a.correct ? 1 : 0,
          input.now,
        );
      }
      const day = bangkokDay(input.now);
      const setInc = current.kind === 'quiz' ? 0 : 1;
      if (answered > 0 || setInc > 0) {
        this.sql.exec(
          `INSERT INTO kru_days (day, questions, sets) VALUES (?, ?, ?)
           ON CONFLICT (day) DO UPDATE SET
             questions = kru_days.questions + excluded.questions,
             sets = kru_days.sets + excluded.sets`,
          day,
          answered,
          setInc,
        );
      }
      this.sql.exec(`DELETE FROM kru_answers WHERE at < ?`, input.now - ANSWER_KEEP_MS);
      // WSEC-19: keep question snapshots on open attempts + the most recent 30 finished attempts.
      const prunedPayload = this.sql.exec(
        `UPDATE kru_attempt_payload SET questions = NULL
         WHERE questions IS NOT NULL
           AND attempt_id IN (
             SELECT id FROM kru_attempts
             WHERE finished_at IS NOT NULL
             ORDER BY finished_at DESC, id DESC
             LIMIT -1 OFFSET ?
           )`,
        FINISHED_QUESTION_PAYLOAD_KEEP,
      );
      prunedPayload.toArray();
      const prunedLegacy = this.sql.exec(
        `UPDATE kru_attempts SET questions = NULL
         WHERE questions IS NOT NULL
           AND finished_at IS NOT NULL
           AND id IN (
             SELECT id FROM kru_attempts
             WHERE finished_at IS NOT NULL
             ORDER BY finished_at DESC, id DESC
             LIMIT -1 OFFSET ?
           )`,
        FINISHED_QUESTION_PAYLOAD_KEEP,
      );
      prunedLegacy.toArray();
      if (prunedPayload.rowsWritten > 0 || prunedLegacy.rowsWritten > 0) {
        this.gcQuestionBlobs();
      }
      return this.getAttempt(input.id);
    }
  }

  /** Every attempt without its per-question detail (history, lesson cards, celebration). */
  listAttempts(): KruAttempt[] {
    return this.sql
      .exec<AttemptRow>(
        `SELECT id, kind, ref_id, part_id, started_at, finished_at, total, correct, answered, limit_sec, used_sec, pct,
           info, '[]' AS question_ids, NULL AS state, NULL AS result FROM kru_attempts ORDER BY started_at`,
      )
      .toArray()
      .map((r) => {
        const { questionIds: _q, state: _s, answers: _a, questions: _k, info: _i, ...summary } = toAttempt(r);
        return summary;
      });
  }

  /** Answered questions for the analysis, newest first, since `since` (epoch ms). */
  answers(input: { since: number }): (AnsweredQuestion & { questionId: string })[] {
    return this.sql
      .exec<{ question_id: string; part_id: string; subject_id: string; topic_id: string; correct: number; at: number }>(
        `SELECT question_id, part_id, subject_id, topic_id, correct, at FROM kru_answers WHERE at >= ? ORDER BY at DESC`,
        input.since,
      )
      .toArray()
      .map((r) => ({ questionId: r.question_id, partId: r.part_id as KruPartId, subjectId: r.subject_id, topicId: r.topic_id, correct: r.correct === 1, at: r.at }));
  }

  /** Mistake notebook entries, newest first, optionally filtered by part and/or subject. */
  listMistakes(input?: { partId?: string; subjectId?: string }): MistakeRecord[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (input?.partId) {
      clauses.push('part_id = ?');
      params.push(input.partId);
    }
    if (input?.subjectId) {
      clauses.push('subject_id = ?');
      params.push(input.subjectId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return this.sql
      .exec<MistakeRow>(
        `SELECT question_id, part_id, subject_id, topic_id, wrong_count, updated_at FROM kru_mistakes ${where} ORDER BY updated_at DESC, question_id ASC`,
        ...params,
      )
      .toArray()
      .map((r) => ({
        questionId: r.question_id,
        partId: r.part_id as KruPartId,
        subjectId: r.subject_id,
        topicId: r.topic_id,
        wrongCount: r.wrong_count,
        updatedAt: r.updated_at,
      }));
  }

  /** Daily plan progress and active Bangkok days (last 1000 days) for strict streak calculation. */
  dailyStats(input: { today: string; since?: number }): { doneToday: number; activeDays: string[]; todayByPart: Record<string, { done: number; right: number }> } {
    const todayByPart: Record<string, { done: number; right: number }> = {};
    if (typeof input.since === 'number') {
      for (const r of this.sql
        .exec<{ part_id: string; done: number; ok: number | null }>(
          `SELECT part_id, COUNT(*) AS done, SUM(correct) AS ok FROM kru_answers WHERE at >= ? GROUP BY part_id`,
          input.since,
        )
        .toArray())
        todayByPart[r.part_id] = { done: r.done, right: r.ok ?? 0 };
    }
    const todayRow = this.sql.exec<{ questions: number }>(`SELECT questions FROM kru_days WHERE day = ?`, input.today).toArray()[0];
    const since = addDays(input.today, -1000);
    const activeDays = this.sql
      .exec<{ day: string }>(`SELECT day FROM kru_days WHERE day >= ? AND day <= ? AND questions > 0 ORDER BY day ASC`, since, input.today)
      .toArray()
      .map((r) => r.day);
    return { doneToday: todayRow?.questions ?? 0, activeDays, todayByPart };
  }

  /**
   * Everything kept for the learner's data download: profile and notebook, when they joined,
   * calendar marks, lesson reading, and every attempt with the learner's choices and whether each
   * was right (which the review already showed). No answer key.
   */
  /** บันทึกไว้: saved lessons and questions, newest first. */
  listSaved(): SavedRecord[] {
    return this.sql
      .exec<{ kind: KruSavedKind; item_id: string; part_id: string; subject_id: string; saved_at: number }>(`SELECT * FROM kru_saved ORDER BY saved_at DESC, item_id`)
      .toArray()
      .map((r) => ({ kind: r.kind, id: r.item_id, partId: r.part_id, subjectId: r.subject_id, savedAt: r.saved_at }));
  }

  /**
   * Saves or unsaves one item. A question can be saved only once the learner has answered it
   * (the saved list shows its answer key). Returns 'full' at MAX_SAVED, 'not_answered' for a
   * question never answered, else 'ok'.
   */
  setSaved(input: { kind: KruSavedKind; id: string; partId: string; subjectId: string; saved: boolean; now: number }): 'ok' | 'full' | 'not_answered' {
    return this.transaction(() => {
      if (!input.saved) {
        this.sql.exec(`DELETE FROM kru_saved WHERE kind = ? AND item_id = ?`, input.kind, input.id);
        return 'ok' as const;
      }
      if (input.kind === 'question' && this.sql.exec(`SELECT 1 FROM kru_answers WHERE question_id = ? LIMIT 1`, input.id).toArray().length === 0) return 'not_answered' as const;
      const exists = this.sql.exec(`SELECT 1 FROM kru_saved WHERE kind = ? AND item_id = ?`, input.kind, input.id).toArray().length > 0;
      if (!exists && this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM kru_saved`).one().n >= MAX_SAVED) return 'full' as const;
      this.sql.exec(
        `INSERT INTO kru_saved (kind, item_id, part_id, subject_id, saved_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(kind, item_id) DO NOTHING`,
        input.kind,
        input.id,
        input.partId,
        input.subjectId,
        input.now,
      );
      return 'ok' as const;
    });
  }

  /** Checks whether the learner has ever answered `questionId` (used before R2 lookups on PUT /saved). */
  hasAnswered(questionId: string): boolean {
    return this.sql.exec(`SELECT 1 FROM kru_answers WHERE question_id = ? LIMIT 1`, questionId).toArray().length > 0;
  }

  /** Calendar marks and plan start day in one DO RPC. */
  calendarData(input: { today: string }): { marks: CalendarMark[]; planStart: string } {
    return { marks: this.listMarks(), planStart: this.planStart(input.today) };
  }

  /** Reading state and finished quiz attempts for one lesson in one DO RPC. */
  lessonData(input: { lessonId: string }): { seen: string[]; attempts: KruAttempt[] } {
    const attempts = this.sql
      .exec<AttemptRow>(
        `SELECT id, kind, ref_id, part_id, started_at, finished_at, total, correct, answered, limit_sec, used_sec, pct,
           info, '[]' AS question_ids, NULL AS state, NULL AS result
         FROM kru_attempts WHERE kind = 'quiz' AND ref_id = ? AND finished_at IS NOT NULL ORDER BY started_at`,
        input.lessonId,
      )
      .toArray()
      .map((r) => {
        const { questionIds: _q, state: _s, answers: _a, questions: _k, info: _i, ...summary } = toAttempt(r);
        return summary;
      });
    return { seen: this.getReading(input.lessonId), attempts };
  }

  /** Daily plan stats plus any open daily attempt summary in one DO RPC. */
  dailyOverview(input: { today: string; since: number; refId?: string }): {
    doneToday: number;
    activeDays: string[];
    todayByPart: Record<string, { done: number; right: number }>;
    openAttemptId: string | null;
    openQuestionCount: number | null;
  } {
    const stats = this.dailyStats({ today: input.today, since: input.since });
    const refId = input.refId ?? `daily:${input.today}`;
    const open = this.sql
      .exec<{ id: string; total: number }>(
        `SELECT id, total FROM kru_attempts WHERE kind = 'daily' AND ref_id = ? AND finished_at IS NULL ORDER BY started_at DESC LIMIT 1`,
        refId,
      )
      .toArray()[0];
    return {
      ...stats,
      openAttemptId: open?.id ?? null,
      openQuestionCount: open?.total ?? null,
    };
  }

  /**
   * Aggregates answer counts by (part_id, subject_id, topic_id) inside SQLite for the last
   * `windowDays` days, falling back to all-time (<= now) only when the window is empty.
   */
  analysisSummary(input: { now: number; windowDays?: number; includeAttempts?: boolean }): AnalysisSummary {
    const windowDays = input.windowDays ?? 7;
    const since = input.now - windowDays * 86_400_000;
    let rows = this.sql
      .exec<{ part_id: string; subject_id: string; topic_id: string; answered: number; ok: number | null }>(
        `SELECT part_id, subject_id, topic_id, COUNT(*) AS answered, SUM(correct) AS ok
         FROM kru_answers WHERE at >= ? AND at <= ?
         GROUP BY part_id, subject_id, topic_id`,
        since,
        input.now,
      )
      .toArray();
    let usedWindow: number | null = windowDays;
    let empty = false;
    if (rows.length === 0) {
      rows = this.sql
        .exec<{ part_id: string; subject_id: string; topic_id: string; answered: number; ok: number | null }>(
          `SELECT part_id, subject_id, topic_id, COUNT(*) AS answered, SUM(correct) AS ok
           FROM kru_answers WHERE at <= ?
           GROUP BY part_id, subject_id, topic_id`,
          input.now,
        )
        .toArray();
      if (rows.length > 0) {
        usedWindow = null;
      } else {
        const hasAny = this.sql.exec(`SELECT 1 FROM kru_answers LIMIT 1`).toArray().length > 0;
        usedWindow = hasAny ? null : windowDays;
        empty = !hasAny;
      }
    }
    return {
      windowDays: usedWindow,
      empty,
      rows: rows.map((r) => ({
        partId: r.part_id as KruPartId,
        subjectId: r.subject_id,
        topicId: r.topic_id,
        answered: r.answered,
        correct: r.ok ?? 0,
      })),
      attempts: input.includeAttempts === false ? [] : this.listAttempts(),
    };
  }

  /** Context for POST /daily/start in one DO RPC: open attempt if any, else summary + answeredIds (or legacy answers) and profile. */
  dailyStartContext(input: { refId: string; since: number; now?: number }):
    | { open: StoredAttempt; answers: null; summary: null; answeredIds: null; profile: null }
    | { open: null; answers: null; summary: AnalysisSummary; answeredIds: string[]; profile: KruProfile | null }
    | { open: null; answers: (AnsweredQuestion & { questionId: string })[]; summary: null; answeredIds: null; profile: KruProfile | null } {
    const open = this.openAttempt({ kind: 'daily', refId: input.refId });
    if (open) return { open, answers: null, summary: null, answeredIds: null, profile: null };
    if (typeof input.now === 'number') {
      const summary = this.analysisSummary({ now: input.now, windowDays: 7, includeAttempts: false });
      const answeredIds = this.sql
        .exec<{ question_id: string }>(`SELECT DISTINCT question_id FROM kru_answers`)
        .toArray()
        .map((r) => r.question_id);
      return { open: null, answers: null, summary, answeredIds, profile: this.getProfile() };
    }
    return { open: null, answers: this.answers({ since: input.since }), summary: null, answeredIds: null, profile: this.getProfile() };
  }

  /** Answers and attempt summaries for GET /analysis in one DO RPC. */
  analysisData(input: { since: number }): { answers: (AnsweredQuestion & { questionId: string })[]; attempts: KruAttempt[] } {
    return { answers: this.answers(input), attempts: this.listAttempts() };
  }

  /** Profile, enrolledAt, and attempt summaries for admin learnerDetail in one DO RPC. */
  learnerSummary(): { profile: KruProfile | null; enrolledAt: number | null; attempts: KruAttempt[] } {
    return { profile: this.getProfile(), enrolledAt: this.enrolledAt(), attempts: this.listAttempts() };
  }

  exportAll(): KruDataExport & { days: { day: string; questions: number; sets: number }[] } {
    const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
    const enrolled = this.enrolledAt();
    return {
      profile: this.getProfile(),
      enrolledAt: iso(enrolled),
      calendar: this.listMarks(),
      reading: this.sql
        .exec<{ lesson_id: string; seen: string; updated_at: number }>(`SELECT * FROM kru_reading ORDER BY lesson_id`)
        .toArray()
        .map((r) => ({ lessonId: r.lesson_id, seen: JSON.parse(r.seen) as string[], updatedAt: iso(r.updated_at) })),
      saved: this.listSaved().map((r) => ({ kind: r.kind, id: r.id, partId: r.partId, subjectId: r.subjectId, savedAt: new Date(r.savedAt).toISOString() })),
      mistakes: this.listMistakes().map((m) => ({
        questionId: m.questionId,
        partId: m.partId,
        subjectId: m.subjectId,
        wrongCount: m.wrongCount,
        updatedAt: new Date(m.updatedAt).toISOString(),
      })),
      days: this.sql
        .exec<{ day: string; questions: number; sets: number }>(`SELECT day, questions, sets FROM kru_days ORDER BY day`)
        .toArray(),
      attempts: this.sql
        .exec<{
          id: string;
          kind: string;
          ref_id: string;
          started_at: number;
          finished_at: number | null;
          total: number;
          correct: number;
          answered: number;
          pct: number | null;
          limit_sec: number | null;
          used_sec: number;
          result: string | null;
          state: string | null;
        }>(
          `SELECT a.id, a.kind, a.ref_id, a.started_at, a.finished_at, a.total, a.correct, a.answered, a.pct,
             a.limit_sec, a.used_sec, COALESCE(p.result, a.result) AS result, a.state
           FROM kru_attempts a
           LEFT JOIN kru_attempt_payload p ON p.attempt_id = a.id
           ORDER BY a.started_at, a.id`,
        )
        .toArray()
        .map((r) => {
          const answers = r.result ? (JSON.parse(r.result) as ScoredKruAnswer[]) : [];
          const state = r.state ? (JSON.parse(r.state) as AttemptState) : null;
          return {
            id: r.id,
            kind: r.kind as KruAttemptKind,
            refId: r.ref_id,
            startedAt: iso(r.started_at),
            finishedAt: iso(r.finished_at),
            total: r.total,
            correct: r.correct,
            answered: r.answered,
            pct: r.pct ?? null,
            limitSec: r.limit_sec,
            usedSec: r.used_sec,
            answers: answers.map((x) => ({ questionId: x.questionId, choice: x.choice, correct: x.correct })),
            inProgress: state ? { answers: state.answers, flagged: state.flagged } : null,
          };
        }),
    };
  }
}

/** The methods UserProgress.kru() may call. */
export const KRU_OPS = [
  'getProfile',
  'putProfile',
  'patchProfile',
  'enrolledAt',
  'profileAndEnrolled',
  'planStart',
  'listMarks',
  'addMark',
  'getMark',
  'updateMark',
  'deleteMark',
  'getReading',
  'addReading',
  'startAttempt',
  'getAttempt',
  'openAttempt',
  'startSet',
  'openPage',
  'saveState',
  'saveStateValidated',
  'finishAttempt',
  'recordQuiz',
  'listAttempts',
  'answers',
  'listMistakes',
  'listSaved',
  'setSaved',
  'hasAnswered',
  'dailyStats',
  'calendarData',
  'lessonData',
  'dailyOverview',
  'dailyStartContext',
  'analysisData',
  'analysisSummary',
  'learnerSummary',
  'exportAll',
] as const satisfies readonly (keyof KruStore)[];

export type KruOp = (typeof KRU_OPS)[number];
