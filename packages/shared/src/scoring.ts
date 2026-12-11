import type { Question } from './content';

/** What the client sends for one question of a set. `choice` is null when unanswered. */
export interface AnswerInput {
  questionId: string;
  choice: number | null;
  /** Time spent on the question, in milliseconds (optional). */
  timeMs?: number;
}

export type AnswerKey = Pick<Question, 'subjectId' | 'topicId' | 'answerIndex' | 'choices'>;

export interface ScoredAnswer {
  questionId: string;
  subjectId: string;
  topicId: string;
  choice: number | null;
  correct: boolean;
  timeMs: number;
}

export interface TopicScore {
  topicId: string;
  subjectId: string;
  correct: number;
  total: number;
}

export interface SubjectScore {
  subjectId: string;
  correct: number;
  total: number;
  /** Rounded percentage, 0-100. */
  pct: number;
}

export interface AttemptScore {
  total: number;
  correct: number;
  answered: number;
  /** Rounded percentage of `total`, 0-100. */
  pct: number;
  bySubject: SubjectScore[];
  byTopic: TopicScore[];
  answers: ScoredAnswer[];
}

export class UnknownQuestionError extends Error {
  constructor(readonly questionId: string) {
    super(`unknown question: ${questionId}`);
    this.name = 'UnknownQuestionError';
  }
}

export function percent(correct: number, total: number): number {
  return total > 0 ? Math.round((correct / total) * 100) : 0;
}

/**
 * Scores a set of answers against the answer key. Each question counts once (the first answer for a
 * repeated ID wins). Unanswered questions count as wrong. Throws UnknownQuestionError for IDs that
 * are not in the key, and for choices outside the question's range.
 */
export function scoreAnswers(key: ReadonlyMap<string, AnswerKey>, answers: readonly AnswerInput[]): AttemptScore {
  const seen = new Set<string>();
  const scored: ScoredAnswer[] = [];
  for (const a of answers) {
    if (seen.has(a.questionId)) continue;
    seen.add(a.questionId);
    const q = key.get(a.questionId);
    if (!q) throw new UnknownQuestionError(a.questionId);
    const choice = a.choice === null || a.choice === undefined ? null : a.choice;
    if (choice !== null && (!Number.isInteger(choice) || choice < 0 || choice >= q.choices.length)) {
      throw new UnknownQuestionError(`${a.questionId}#${String(choice)}`);
    }
    const timeMs = Number.isFinite(a.timeMs) ? Math.max(0, Math.min(Math.round(a.timeMs!), 60 * 60 * 1000)) : 0;
    scored.push({
      questionId: a.questionId,
      subjectId: q.subjectId,
      topicId: q.topicId,
      choice,
      correct: choice === q.answerIndex,
      timeMs,
    });
  }

  const subjects = new Map<string, SubjectScore>();
  const topics = new Map<string, TopicScore>();
  for (const s of scored) {
    const sub = subjects.get(s.subjectId) ?? { subjectId: s.subjectId, correct: 0, total: 0, pct: 0 };
    sub.total += 1;
    if (s.correct) sub.correct += 1;
    subjects.set(s.subjectId, sub);
    const top = topics.get(s.topicId) ?? { topicId: s.topicId, subjectId: s.subjectId, correct: 0, total: 0 };
    top.total += 1;
    if (s.correct) top.correct += 1;
    topics.set(s.topicId, top);
  }
  for (const sub of subjects.values()) sub.pct = percent(sub.correct, sub.total);

  const correct = scored.filter((s) => s.correct).length;
  return {
    total: scored.length,
    correct,
    answered: scored.filter((s) => s.choice !== null).length,
    pct: percent(correct, scored.length),
    bySubject: [...subjects.values()],
    byTopic: [...topics.values()],
    answers: scored,
  };
}

export type AttemptKind = 'lesson' | 'drill' | 'placement' | 'mock';

/**
 * XP for a finished set: practice earns 10 per correct answer plus 10 for a perfect set of 5 or
 * more; mock exams and placement earn 5 per correct answer.
 */
export function xpFor(kind: AttemptKind, score: Pick<AttemptScore, 'correct' | 'total'>): number {
  if (kind === 'mock' || kind === 'placement') return score.correct * 5;
  const perfect = score.total >= 5 && score.correct === score.total ? 10 : 0;
  return score.correct * 10 + perfect;
}

/** Stars for a unit attempt: 3 at 90% or more, 2 at 70%, 1 at 50%, otherwise 0. */
export function starsFor(pct: number): 0 | 1 | 2 | 3 {
  if (pct >= 90) return 3;
  if (pct >= 70) return 2;
  if (pct >= 50) return 1;
  return 0;
}

/** A unit counts as passed (and unlocks the next one) with at least one star. */
export const UNIT_PASS_PCT = 50;

/** Combo counter for the practice progress bar: +1 on a correct answer, reset on a wrong one. */
export function nextCombo(previous: number, correct: boolean): number {
  return correct ? previous + 1 : 0;
}

/** The "5 in a row" badge shows from 5 correct answers in a row. */
export const COMBO_THRESHOLD = 5;

export interface SubjectResult extends SubjectScore {
  title: string;
  passPct: number;
  passed: boolean;
}

export interface ExamResult {
  pct: number;
  correct: number;
  total: number;
  /** OCSC rule: every subject must reach its own pass mark in the same sitting. */
  passed: boolean;
  subjects: SubjectResult[];
}

/** Applies each subject's pass mark (percent) to a mock-exam score. */
export function judgeExam(
  score: Pick<AttemptScore, 'pct' | 'correct' | 'total' | 'bySubject'>,
  subjects: readonly { id: string; title: string; passPct: number }[],
): ExamResult {
  const results: SubjectResult[] = subjects.map((s) => {
    const got = score.bySubject.find((b) => b.subjectId === s.id) ?? { subjectId: s.id, correct: 0, total: 0, pct: 0 };
    return { ...got, title: s.title, passPct: s.passPct, passed: got.total > 0 && got.pct >= s.passPct };
  });
  return {
    pct: score.pct,
    correct: score.correct,
    total: score.total,
    passed: results.length > 0 && results.every((r) => r.passed),
    subjects: results,
  };
}
