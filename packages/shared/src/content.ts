/**
 * Content model: exams, subjects, topics, units, question packs.
 *
 * Question packs are versioned JSON (e.g. analytic.v2.json). The source, with the answer key, is in
 * content/packs and is bundled into the Worker only. The browser downloads the public copy from
 * /packs (apps/app/public/packs, written by `bun run packs`), which has no answers or explanations;
 * practice checks one answer at a time with GET /api/check, and mock exams are scored on the server.
 * The catalog describes the exam structure; it is bundled into the app and the Worker, so the home
 * screen needs no request.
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

/**
 * A question pack. Two forms exist:
 * - KeyedPack (content/packs, server only): questions carry the answer and the explanation. The
 *   Worker bundles these to score attempts and to answer GET /api/check.
 * - QuestionPack (apps/app/public/packs, what the browser downloads): the same pack through
 *   toPublicPack(), which keeps only PUBLIC_QUESTION_FIELDS, so no answer ever reaches the browser.
 */
export interface QuestionPack<Q extends Question = Question> {
  id: string;
  /** Must match the ".vN.json" suffix of the file name. */
  version: number;
  examId: string;
  title: string;
  kind: 'subject' | 'mock';
  /** True when the pack is an original sample written for practice. */
  sample?: boolean;
  subjectId?: string;
  /** Mock packs only: time limit in seconds. */
  timeLimitSec?: number;
  questions: Q[];
}

/** A pack with its answer key (content/packs). Never served to the browser. */
export type KeyedPack = QuestionPack<KeyedQuestion>;

/** A question as the browser gets it: no answer and no explanation. */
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
  /** Optional hint behind the bulb button (practice mode only). It must not give the answer away. */
  hint?: string;
  /** Optional difficulty level from 1 (easiest) to 5 (hardest). */
  difficulty?: 1 | 2 | 3 | 4 | 5;
  sample?: boolean;
}

/** A question with its answer key, as the server holds it. */
export interface KeyedQuestion extends Question {
  /** Index into `choices`. */
  answerIndex: number;
  /** Short explanation shown after answering; in the kru เฉลย it is the แนวคิด (concept). */
  explanation: string;
  /** Optional numbered วิธีทำ steps of the kru เฉลย. */
  steps?: string[];
  /** Optional คำนวณ lines of the kru เฉลย (maths only). */
  calc?: string[];
  /** Optional แผนภาพ of the kru เฉลย (maths): the approved series diagram, wide and phone SVG. */
  diagram?: { wide: string; phone: string };
  /** Optional legal/syllabus citation shown after answering (server-only until review). */
  refRule?: string;
  /** Optional common-trap note shown after answering (server-only until review). */
  trapNote?: string;
}

/** What answering reveals about one question: the right choice and why. */
export type AnswerReveal = Pick<KeyedQuestion, 'answerIndex' | 'explanation'>;

/** The fields a question served to the browser may carry; everything else is dropped. */
export const PUBLIC_QUESTION_FIELDS = [
  'id',
  'subjectId',
  'topicId',
  'passage',
  'table',
  'prompt',
  'choices',
  'hint',
  'difficulty',
  'sample',
] as const satisfies readonly (keyof Question)[];

/** The fields a pack served to the browser may carry. */
export const PUBLIC_PACK_FIELDS = [
  'id',
  'version',
  'examId',
  'title',
  'kind',
  'sample',
  'subjectId',
  'timeLimitSec',
  'questions',
] as const satisfies readonly (keyof QuestionPack)[];

/** Fields that hold the answer key. They must never appear in a pack served to the browser. */
export const ANSWER_FIELDS = ['answerIndex', 'explanation', 'steps', 'calc', 'diagram', 'refRule', 'trapNote'] as const satisfies readonly (keyof KeyedQuestion)[];

/** Answer-only fields plus print/legacy aliases that must never leak in public JSON or HTML. */
export const FORBIDDEN_ANSWER_FIELDS = [...ANSWER_FIELDS, 'wrongWhy', 'ref_rule', 'trap_note'] as const;

function pick<T extends object>(source: T, fields: readonly string[]): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = (source as Record<string, unknown>)[f];
    if (v !== undefined) out[f] = v;
  }
  return out as Partial<T>;
}

/** The browser's copy of a pack: an allow-list of fields, so answers (and any new field) stay out. */
export function toPublicPack(pack: KeyedPack): QuestionPack {
  return {
    ...(pick(pack, PUBLIC_PACK_FIELDS.filter((f) => f !== 'questions')) as Omit<QuestionPack, 'questions'>),
    questions: pack.questions.map((q) => pick(q, PUBLIC_QUESTION_FIELDS) as Question),
  };
}

export interface QuestionTable {
  caption?: string;
  header: string[];
  rows: string[][];
}

/** Legacy 5-question pack from the spike, served only by experiments/vite-baseline (public/packs/sample-5.json). */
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

/** Mock-exam minutes in proportion to the real exam, rounded to whole minutes (at least 1, or 0 for invalid inputs). */
export function proportionalMinutes(questionCount: number, realQuestionCount: number, realMinutes: number): number {
  if (
    !Number.isFinite(questionCount) ||
    !Number.isFinite(realQuestionCount) ||
    !Number.isFinite(realMinutes) ||
    realQuestionCount <= 0 ||
    questionCount <= 0 ||
    realMinutes <= 0
  ) {
    return 0;
  }
  return Math.max(1, Math.round((questionCount * realMinutes) / realQuestionCount));
}
