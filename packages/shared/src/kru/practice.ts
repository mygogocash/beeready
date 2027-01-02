import type { KruCatalog, KruPartId, KruSetInfo } from './catalog';

/**
 * Practice sets: the intro's timer (T3), the attempt record, history, and the pass celebration.
 *
 * Timer (T3, one row: switch, "จับเวลา", a typed minutes box):
 * - a full set (สอบชุดเต็ม) always runs on its fixed time; the intro shows it locked;
 * - a subject set suggests SUGGESTED_MINUTES_PER_QUESTION per question ("แนะนำ 15 นาที (1.5 นาทีต่อข้อ)"),
 *   and the learner can type over it or switch the timer off.
 */

export const SUGGESTED_MINUTES_PER_QUESTION = 1.5;
export const MAX_SET_MINUTES = 300;

export type TimerPlan =
  | { mode: 'locked'; minutes: number; confirmed: boolean }
  | { mode: 'adjustable'; suggestedMinutes: number };

export function timerPlan(set: KruSetInfo): TimerPlan {
  if (set.kind === 'full') {
    const minutes =
      typeof set.minutes === 'number' && Number.isFinite(set.minutes) && set.minutes > 0
        ? set.minutes
        : suggestedMinutes(set.questionCount);
    return { mode: 'locked', minutes, confirmed: set.minutesConfirmed ?? false };
  }
  return { mode: 'adjustable', suggestedMinutes: suggestedMinutes(set.questionCount) };
}

export function suggestedMinutes(questionCount: number): number {
  return Math.max(1, Math.ceil(questionCount * SUGGESTED_MINUTES_PER_QUESTION));
}

/** The typed minutes box: whole minutes from 1 to MAX_SET_MINUTES, else null (keep the old value). */
export function parseMinutes(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= MAX_SET_MINUTES ? n : null;
}

/**
 * The time limit a set starts with, in seconds, or null for no timer. A full set ignores the
 * learner's choice; a subject set uses the typed minutes, else the suggestion.
 */
export function timeLimitSec(set: KruSetInfo, choice: { timerOn: boolean; minutes?: number | null }): number | null {
  const plan = timerPlan(set);
  if (plan.mode === 'locked') return plan.minutes * 60;
  if (!choice.timerOn) return null;
  const m = choice.minutes && choice.minutes >= 1 && choice.minutes <= MAX_SET_MINUTES ? choice.minutes : plan.suggestedMinutes;
  return Math.round(m) * 60;
}

export type KruAttemptKind = 'set' | 'quiz' | 'mistakes' | 'daily';

/** One try at a practice set, a full set, or a lesson's ลองทำ quiz, as the server keeps it. */
export interface KruAttempt {
  id: string;
  kind: KruAttemptKind;
  /** Set id ('set'), or lesson id ('quiz'). */
  refId: string;
  partId: KruPartId;
  startedAt: number;
  /** null while in progress ("ทำค้างไว้"). */
  finishedAt: number | null;
  total: number;
  correct: number;
  answered: number;
  limitSec: number | null;
  usedSec: number;
  /**
   * The score in percent, set when the attempt finishes. A full set weights its subjects by their
   * marks (fullSetPct), so it can differ from correct / total; other attempts use correct / total.
   */
  pct?: number | null;
  /** The set's title when the attempt started (history shows it once the set leaves the catalog). */
  title?: string;
}

/** The attempt's score in percent: the stored score when there is one, else correct / total. */
export function attemptPct(a: Pick<KruAttempt, 'correct' | 'total'> & { pct?: number | null }): number {
  if (typeof a.pct === 'number') return a.pct;
  return a.total > 0 ? Math.round((a.correct * 100) / a.total) : 0;
}

/**
 * A full set's score in percent of the part's marks: each subject counts by its marks (ภาค ก:
 * Analysis 100, English 50, Good teacher 50), whatever the number of questions per subject, the
 * way the real exam adds up. Subjects without questions in the set are left out.
 */
/** `marks`: each subject's full marks kept at the attempt's start (default: the catalog's now). */
export function fullSetPct(
  catalog: KruCatalog,
  partId: KruPartId,
  answers: { subjectId: string; correct: boolean }[],
  marks?: Readonly<Record<string, number>>,
): number {
  const part = catalog.parts.find((p) => p.id === partId);
  if (!part || answers.length === 0) return 0;
  const counts = new Map<string, { count: number; correct: number }>();
  for (const a of answers) {
    let bucket = counts.get(a.subjectId);
    if (!bucket) {
      bucket = { count: 0, correct: 0 };
      counts.set(a.subjectId, bucket);
    }
    bucket.count += 1;
    if (a.correct) bucket.correct += 1;
  }
  let earned = 0;
  let total = 0;
  for (const s of part.subjects) {
    const mine = counts.get(s.id);
    if (!mine) continue;
    const full = marks?.[s.id] ?? s.fullMarks;
    earned += (full * mine.correct) / mine.count;
    total += full;
  }
  if (total <= 0) return 0;
  // Snap to 1e-9 (matching analysis.ts) so floating-point error can't push exact 60% or 57.5% down.
  const exact = Math.round(((earned * 100) / total) * 1e9) / 1e9;
  const pct = Math.round(exact);
  // 59.72 shows as 60 but is below the pass line, as analysis also treats it: never round up onto it.
  const line = catalog.passPct;
  return exact < line && pct >= line ? line - 1 : pct;
}

export function isPass(a: Pick<KruAttempt, 'correct' | 'total'> & { pct?: number | null }, passPct: number): boolean {
  return attemptPct(a) >= passPct;
}

export interface HistoryRow {
  setId: string;
  title: string;
  /** The attempt this row shows: the latest finished one, or the unfinished one for "ทำค้างไว้". */
  attemptId: string;
  at: number;
  questionCount: number;
  correct: number;
  pct: number;
}

export interface PracticeHistory {
  passed: HistoryRow[];
  below: HistoryRow[];
  inProgress: HistoryRow[];
}

/**
 * Practice history of one part, one row per set, newest first:
 * - passed / below: by the set's latest finished attempt (its เฉลย is always viewable);
 * - inProgress: sets whose newest attempt is unfinished.
 * A set can be in progress and also in passed or below from an earlier finished try.
 */
export function practiceHistory(catalog: KruCatalog, attempts: KruAttempt[], partId: KruPartId): PracticeHistory {
  const out: PracticeHistory = { passed: [], below: [], inProgress: [] };
  const setsById = new Map<string, KruSetInfo>(catalog.sets.map((s) => [s.id, s]));
  const bySet = new Map<string, { latestFinished: KruAttempt | null; newest: KruAttempt }>();
  for (const a of attempts) {
    if (a.kind !== 'set' || a.partId !== partId) continue;
    let bucket = bySet.get(a.refId);
    if (!bucket) {
      bucket = { latestFinished: a.finishedAt !== null ? a : null, newest: a };
      bySet.set(a.refId, bucket);
      continue;
    }
    if (a.finishedAt !== null && (!bucket.latestFinished || a.finishedAt > (bucket.latestFinished.finishedAt as number))) {
      bucket.latestFinished = a;
    }
    if (a.startedAt > bucket.newest.startedAt) {
      bucket.newest = a;
    }
  }
  for (const [setId, { latestFinished, newest }] of bySet) {
    // A set no longer in the catalog keeps its rows (its เฉลย stays viewable) under its old title.
    const set = setsById.get(setId);
    const row = (a: KruAttempt): HistoryRow => ({
      setId,
      title: set?.title ?? a.title ?? setId,
      attemptId: a.id,
      at: a.finishedAt ?? a.startedAt,
      // The attempt's own count: the set may have more or fewer questions now.
      questionCount: a.total,
      correct: a.correct,
      pct: attemptPct(a),
    });
    if (latestFinished) (isPass(latestFinished, catalog.passPct) ? out.passed : out.below).push(row(latestFinished));
    if (newest.finishedAt === null) out.inProgress.push(row(newest));
  }
  for (const k of ['passed', 'below', 'inProgress'] as const) out[k].sort((a, b) => b.at - a.at);
  return out;
}

/** The "ชุดใหม่" card: the first set of the part (in setsOf order) never started, or null. */
export function nextNewSet(sets: KruSetInfo[], attempts: KruAttempt[]): KruSetInfo | null {
  const started = new Set(attempts.filter((a) => a.kind === 'set').map((a) => a.refId));
  return sets.find((s) => !started.has(s.id)) ?? null;
}

/** The latest finished full set of a part: the "สอบชุดเต็มล่าสุด 64%" pill on the ภาค banner. */
export function latestFullSet(catalog: KruCatalog, attempts: KruAttempt[], partId: KruPartId): KruAttempt | null {
  const full = new Set(catalog.sets.filter((s) => s.partId === partId && s.kind === 'full').map((s) => s.id));
  let latest: KruAttempt | null = null;
  for (const a of attempts) {
    if (a.kind === 'set' && full.has(a.refId) && a.finishedAt !== null && (!latest || a.finishedAt > (latest.finishedAt as number))) latest = a;
  }
  return latest;
}

export type PassBadge = 'first-pass' | 'all-answered' | 'faster';

export const PASS_BADGE_TEXT: Record<PassBadge, string> = {
  'first-pass': 'ผ่านครั้งแรก',
  'all-answered': 'ตอบครบทุกข้อ',
  faster: 'เร็วกว่าเวลาแนะนำ',
};

/**
 * The ~3 second celebration after a pass (60% or more), with its badges. null = no celebration
 * (below the pass line). `earlier` is the learner's other finished attempts of the same set.
 */
export function celebration(attempt: KruAttempt, earlier: KruAttempt[], set: KruSetInfo, passPct: number): { badges: PassBadge[]; pct: number } | null {
  if (attempt.finishedAt === null || !isPass(attempt, passPct)) return null;
  const badges: PassBadge[] = [];
  if (!earlier.some((e) => e.id !== attempt.id && e.finishedAt !== null && isPass(e, passPct))) badges.push('first-pass');
  if (attempt.answered >= attempt.total) badges.push('all-answered');
  const plan = timerPlan(set);
  const targetSec = (plan.mode === 'locked' ? plan.minutes : plan.suggestedMinutes) * 60;
  if (attempt.usedSec > 0 && attempt.usedSec < targetSec) badges.push('faster');
  return { badges, pct: attemptPct(attempt) };
}

/** How long the celebration plays before the results page (tap skips it). */
export const CELEBRATION_MS = 3000;

/** Questions `from` to `to` (1-based, inclusive) of one subject. */
export interface PrintSection {
  title: string;
  from: number;
  to: number;
}

/** One section per subject, or none when a subject comes back after another (mixed order) or is alone. */
export function printSections(questions: { subjectId: string }[], titleOf: (subjectId: string) => string | undefined): PrintSection[] {
  const out: (PrintSection & { id: string })[] = [];
  questions.forEach((q, i) => {
    const last = out[out.length - 1];
    if (last?.id === q.subjectId) last.to = i + 1;
    else out.push({ id: q.subjectId, title: titleOf(q.subjectId) ?? '', from: i + 1, to: i + 1 });
  });
  const mixed = new Set(out.map((s) => s.id)).size !== out.length;
  if (out.length < 2 || mixed || out.some((s) => !s.title)) return [];
  return out.map(({ title, from, to }) => ({ title, from, to }));
}
