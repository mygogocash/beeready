/**
 * The ครูผู้ช่วย part of a learner's Durable Object: profile and notebook, calendar marks, lesson
 * reading, and every try at a lesson quiz, practice set or full set.
 *
 * It lives in a UserProgress object of its own, named kruObjectName(userId) (one call,
 * UserProgress.kru()), apart from the ก.พ. object, so no ก.พ. "reset progress" (from this Worker
 * or an older one) can reach it. Account deletion and the purge queue erase both objects, and the
 * tombstone then blocks it. Its tables have their own names (kru_*) and are created on first use.
 */
import { type AnsweredQuestion, type CalendarMark, type KruAttempt, type KruAttemptKind, type KruAttemptState, type KruDataExport, type KruPartId, type KruProfile, type MarkInput, addDays, bangkokDay } from '@beeready/shared';
import { MAX_SAVED, MAX_USER_MARKS, type KruSavedKind, type ProfileField, parseKruProfile } from '@beeready/shared';

/** One saved item (บันทึกไว้). */
export interface SavedRecord {
  kind: KruSavedKind;
  id: string;
  partId: string;
  subjectId: string;
  savedAt: number;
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
     question_ids TEXT NOT NULL, state TEXT, result TEXT, pct INTEGER, state_rev INTEGER, page_epoch INTEGER NOT NULL DEFAULT 0, saved_epoch INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS kru_attempts_ref ON kru_attempts (kind, ref_id, started_at)`,
  `CREATE TABLE IF NOT EXISTS kru_answers (
     attempt_id TEXT NOT NULL, question_id TEXT NOT NULL, part_id TEXT NOT NULL, subject_id TEXT NOT NULL,
     topic_id TEXT NOT NULL, correct INTEGER NOT NULL, at INTEGER NOT NULL,
     PRIMARY KEY (attempt_id, question_id))`,
  `CREATE INDEX IF NOT EXISTS kru_answers_at ON kru_answers (at)`,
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

function toAttempt(r: AttemptRow): StoredAttempt {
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
    questions: r.questions ? (JSON.parse(r.questions) as unknown[]) : null,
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
    for (const stmt of SCHEMA) sql.exec(stmt);
    // Objects created before the stored score existed (development data only).
    const attemptCols = new Set(sql.exec<{ name: string }>(`PRAGMA table_info(kru_attempts)`).toArray().map((c) => c.name));
    if (!attemptCols.has('pct')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN pct INTEGER`);
    if (!attemptCols.has('state_rev')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN state_rev INTEGER`);
    if (!attemptCols.has('page_epoch')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN page_epoch INTEGER NOT NULL DEFAULT 0`);
    if (!attemptCols.has('saved_epoch')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN saved_epoch INTEGER NOT NULL DEFAULT 0`);
    if (!attemptCols.has('questions')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN questions TEXT`);
    if (!attemptCols.has('info')) sql.exec(`ALTER TABLE kru_attempts ADD COLUMN info TEXT`);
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
    this.sql.exec(
      `INSERT INTO kru_attempts (id, kind, ref_id, part_id, started_at, total, limit_sec, question_ids, questions, info)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      input.id,
      input.kind,
      input.refId,
      input.partId,
      input.now,
      input.questionIds.length,
      input.limitSec,
      JSON.stringify(input.questionIds),
      input.questions ? JSON.stringify(input.questions) : null,
      input.info ? JSON.stringify(input.info) : null,
    );
    return this.getAttempt(input.id)!;
  }

  getAttempt(id: string): StoredAttempt | null {
    const r = this.sql.exec<AttemptRow>(`SELECT * FROM kru_attempts WHERE id = ?`, id).toArray()[0];
    return r ? toAttempt(r) : null;
  }

  /** The newest unfinished attempt of a set, to resume it. */
  openAttempt(input: { kind: KruAttemptKind; refId: string }): StoredAttempt | null {
    const r = this.sql
      .exec<AttemptRow>(
        `SELECT id, kind, ref_id, part_id, started_at, finished_at, total, correct, answered, limit_sec, used_sec,
           question_ids, state, NULL AS result, pct, state_rev, page_epoch, saved_epoch, questions, info
         FROM kru_attempts WHERE kind = ? AND ref_id = ? AND finished_at IS NULL ORDER BY started_at DESC LIMIT 1`,
        input.kind,
        input.refId,
      )
      .toArray()[0];
    return r ? toAttempt(r) : null;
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
      if (open && !resumed) this.sql.exec(`DELETE FROM kru_attempts WHERE id = ? AND finished_at IS NULL`, open.id);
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
  }): StoredAttempt | 'stale' | 'changed' | { conflict: Snapshot } | null {
    return this.transaction(() => {
      if (input.fallback) {
        const a = this.getAttempt(input.id);
        if (a && a.finishedAt === null && !sameSnapshot(input.fallback, a.savedEpoch, a.savedSeq)) return 'changed';
      }
      return this.finishIn({ ...input, fromSaved: !!input.fallback });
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
        `UPDATE kru_attempts SET finished_at = ?, correct = ?, answered = ?, used_sec = ?, result = ?, pct = ?, state = NULL WHERE id = ?`,
        input.now,
        correct,
        answered,
        input.usedSec,
        JSON.stringify(input.answers),
        input.pct,
        input.id,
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

  /** Context for POST /daily/start in one DO RPC: open attempt if any, else answers and profile. */
  dailyStartContext(input: { refId: string; since: number }):
    | { open: StoredAttempt; answers: null; profile: null }
    | { open: null; answers: (AnsweredQuestion & { questionId: string })[]; profile: KruProfile | null } {
    const open = this.openAttempt({ kind: 'daily', refId: input.refId });
    if (open) return { open, answers: null, profile: null };
    return { open: null, answers: this.answers({ since: input.since }), profile: this.getProfile() };
  }

  /** Answers and attempt summaries for GET /analysis in one DO RPC. */
  analysisData(input: { since: number }): { answers: (AnsweredQuestion & { questionId: string })[]; attempts: KruAttempt[] } {
    return { answers: this.answers(input), attempts: this.listAttempts() };
  }

  /** Profile, enrolledAt, and attempt summaries for admin learnerDetail in one DO RPC. */
  learnerSummary(): { profile: KruProfile | null; enrolledAt: number | null; attempts: KruAttempt[] } {
    return { profile: this.getProfile(), enrolledAt: this.enrolledAt(), attempts: this.listAttempts() };
  }

  exportAll(): KruDataExport {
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
          `SELECT id, kind, ref_id, started_at, finished_at, total, correct, answered, pct, limit_sec, used_sec, result, state
           FROM kru_attempts ORDER BY started_at, id`,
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
  'learnerSummary',
  'exportAll',
] as const satisfies readonly (keyof KruStore)[];

export type KruOp = (typeof KRU_OPS)[number];
