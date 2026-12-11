/**
 * Content model: exams, subjects, topics, units, question packs.
 *
 * Question packs are static JSON under /packs (apps/app/public/packs), versioned in the file name
 * (e.g. /packs/ocsc-a/analytic.v1.json) and served with cache headers. The catalog describes the
 * exam structure; it is bundled into the app and the Worker, so the home screen needs no request.
 */

export interface Catalog {
  /** Bumped whenever the structure changes (units, topics, pack versions). */
  version: number;
  exams: ExamInfo[];
}

/** Facts about the real exam's format that may be confirmed or not. */
export type ExamFact = 'questionCount' | 'realMinutes';

export function isConfirmed(exam: Pick<ExamInfo, 'unconfirmed'>, fact: ExamFact): boolean {
  return !exam.unconfirmed?.includes(fact);
}

export interface ExamSource {
  /** Where the structure was checked. */
  urls: string[];
  checkedAt: string;
  notes: string;
}

export interface ExamInfo {
  id: string;
  title: string;
  /** Shown in onboarding under the title, e.g. "ปริญญาตรี · e-Exam และ Paper & Pencil". */
  subtitle: string;
  /** false = shown as "เร็ว ๆ นี้" in onboarding and not selectable. */
  available: boolean;
  /** Length of one real sitting in minutes (used to scale mock-exam timers). */
  realMinutes?: number;
  /** Real question count, the sum of the subjects' questionCount. */
  realQuestionCount?: number;
  /**
   * Format values that no official source states (see source.notes). The UI labels them
   * "ยังไม่ยืนยัน". "questionCount" covers realQuestionCount and every subject's questionCount.
   */
  unconfirmed?: ExamFact[];
  subjects?: SubjectInfo[];
  mocks?: MockInfo[];
  /** Question IDs (from the subject packs) used by the 10-question placement quiz. */
  placement?: string[];
  source?: ExamSource;
}

export interface SubjectInfo {
  id: string;
  title: string;
  /** Short label for chips and tabs. */
  shortTitle: string;
  fullMarks: number;
  /** Questions in the real exam (see the exam's `unconfirmed` and source.notes). */
  questionCount: number;
  /** Pass mark in percent of fullMarks for this exam level. */
  passPct: number;
  /** Path of the subject's question pack, e.g. "/packs/ocsc-a/analytic.v1.json". */
  pack: string;
  topics: TopicInfo[];
  units: UnitInfo[];
}

export interface TopicInfo {
  id: string;
  title: string;
}

export interface UnitInfo {
  id: string;
  title: string;
  /** One line under the title. */
  description: string;
  topicIds: string[];
  questionIds: string[];
}

export interface MockInfo {
  id: string;
  title: string;
  pack: string;
  questionCount: number;
  /** Time limit, proportional to the real exam (realMinutes / realQuestionCount per question). */
  minutes: number;
}

export interface QuestionPack {
  id: string;
  /** Must match the ".vN.json" suffix of the file name. */
  version: number;
  examId: string;
  title: string;
  kind: 'subject' | 'mock';
  /** Every question in BeeReady's packs is an original sample written for practice. */
  sample: true;
  subjectId?: string;
  /** Mock packs only: time limit in seconds. */
  timeLimitSec?: number;
  questions: Question[];
}

export interface Question {
  id: string;
  subjectId: string;
  topicId: string;
  /** Optional reading passage shown above the prompt. */
  passage?: string;
  /** Optional data table shown above the prompt (rendered as a grid). */
  table?: QuestionTable;
  /** Prompt; the key term is wrapped in **double asterisks** and rendered highlighted. */
  prompt: string;
  choices: string[];
  /** Index into `choices`. */
  answerIndex: number;
  /** Short explanation shown after answering. */
  explanation: string;
  /** Optional hint behind the bulb button (practice mode only). */
  hint?: string;
  sample: true;
}

export interface QuestionTable {
  caption?: string;
  header: string[];
  rows: string[][];
}

/** Legacy 5-question pack from the spike (/packs/sample-5.json), still used by experiments/vite-baseline. */
export interface SamplePack {
  id: string;
  title: string;
  timeLimitSec: number;
  questions: {
    id: string;
    topic: string;
    prompt: string;
    choices: string[];
    answerIndex: number;
    explanation: string;
  }[];
}

/** Splits a prompt with **key term** markup into plain and highlighted runs. */
export function splitHighlights(text: string): { text: string; highlight: boolean }[] {
  const out: { text: string; highlight: boolean }[] = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), highlight: false });
    out.push({ text: m[1]!, highlight: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), highlight: false });
  return out;
}

/** Plain text without the highlight markup (for sharing, accessibility labels and search). */
export function stripHighlights(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, '$1');
}

export function findExam(catalog: Catalog, examId: string): ExamInfo | undefined {
  return catalog.exams.find((e) => e.id === examId);
}

export interface UnitRef {
  unit: UnitInfo;
  subject: SubjectInfo;
  /** Position within the subject's path, from 0. */
  index: number;
}

export function findUnit(exam: ExamInfo, unitId: string): UnitRef | undefined {
  for (const subject of exam.subjects ?? []) {
    const index = subject.units.findIndex((u) => u.id === unitId);
    if (index >= 0) return { unit: subject.units[index]!, subject, index };
  }
  return undefined;
}

export function topicTitle(exam: ExamInfo, topicId: string): string {
  for (const s of exam.subjects ?? []) {
    const t = s.topics.find((x) => x.id === topicId);
    if (t) return t.title;
  }
  return topicId;
}

export function subjectOfTopic(exam: ExamInfo, topicId: string): SubjectInfo | undefined {
  return exam.subjects?.find((s) => s.topics.some((t) => t.id === topicId));
}

/** Mock-exam minutes in proportion to the real exam, rounded to whole minutes (at least 1). */
export function proportionalMinutes(questionCount: number, realQuestionCount: number, realMinutes: number): number {
  return Math.max(1, Math.round((questionCount * realMinutes) / realQuestionCount));
}
