/**
 * Lesson text (the knowledge page): a small structured format, so the same lesson renders on
 * desktop, phone and the iPad paper view, and editors can write it in the admin later.
 *
 * Inline text may use **bold** (the same markup as question prompts, see splitHighlights).
 * A lesson ends with the ลองทำ quiz: always exactly LESSON_QUIZ_SIZE questions. The quiz questions
 * live in the lesson's question pack with their answers (server only); the doc only names them.
 */

export const LESSON_QUIZ_SIZE = 5;

export type LessonBlock =
  | { type: 'paragraph'; text: string }
  /** A worked example: a label ("Active"), the example itself and a Thai gloss. */
  | { type: 'example'; label?: string; text: string; gloss?: string }
  /** A formula or pattern shown on its own line, e.g. "ประธาน + be + V.3 (+ by ผู้ทำ)". */
  | { type: 'formula'; text: string }
  | { type: 'table'; header: string[]; rows: string[][] }
  /** A tip box ("ทริก: ..."). */
  | { type: 'tip'; text: string }
  | { type: 'list'; items: string[] };

export interface LessonSection {
  id: string;
  title: string;
  blocks: LessonBlock[];
}

export interface LessonDoc {
  /** Same id as the catalog's KruLessonInfo. */
  id: string;
  version: number;
  /** "Active และ Passive Voice" */
  title: string;
  /** One line under the title. */
  subtitle: string;
  /** Small label above the title, e.g. "Grammar บทที่ 4". */
  kicker?: string;
  sections: LessonSection[];
  /** The ลองทำ quiz: exactly LESSON_QUIZ_SIZE question ids from the lesson's pack. */
  quiz: string[];
  /** The practice set suggested at the end ("ไปฝึก English ชุดที่ 3"). */
  practiceSetId?: string;
  /** The next lesson ("บทถัดไป: Tenses"). */
  nextLessonId?: string;
}

const BLOCK_TYPES = new Set(['paragraph', 'example', 'formula', 'table', 'tip', 'list']);

/** Problems in a lesson doc (empty when fine). */
export function validateLesson(doc: LessonDoc): string[] {
  const errors: string[] = [];
  if (!doc.id) errors.push('missing id');
  if (!doc.title?.trim()) errors.push('missing title');
  if (!Array.isArray(doc.sections) || doc.sections.length === 0) errors.push('no sections');
  const sectionIds = new Set<string>();
  for (const s of doc.sections ?? []) {
    if (!s.id || sectionIds.has(s.id)) errors.push(`section id ${s.id || '(empty)'} missing or repeated`);
    sectionIds.add(s.id);
    if (!s.title?.trim()) errors.push(`section ${s.id}: missing title`);
    if (!s.blocks?.length) errors.push(`section ${s.id}: no blocks`);
    for (const b of s.blocks ?? []) {
      if (!BLOCK_TYPES.has(b.type)) {
        errors.push(`section ${s.id}: unknown block type ${(b as { type: string }).type}`);
        continue;
      }
      if (b.type === 'table') {
        if (!b.header.length) errors.push(`section ${s.id}: table without header`);
        for (const r of b.rows) if (r.length !== b.header.length) errors.push(`section ${s.id}: table row has ${r.length} cells, header has ${b.header.length}`);
      } else if (b.type === 'list') {
        if (!b.items.length) errors.push(`section ${s.id}: empty list`);
      } else if (!b.text?.trim()) {
        errors.push(`section ${s.id}: empty ${b.type}`);
      }
    }
  }
  if (doc.quiz?.length !== LESSON_QUIZ_SIZE) errors.push(`quiz must have ${LESSON_QUIZ_SIZE} questions, has ${doc.quiz?.length ?? 0}`);
  if (new Set(doc.quiz).size !== doc.quiz?.length) errors.push('quiz repeats a question');
  return errors;
}

/** The "ในบทนี้" outline: section titles, plus the quiz as the last entry. */
export function lessonOutline(doc: LessonDoc): { id: string; title: string }[] {
  return [...doc.sections.map((s) => ({ id: s.id, title: s.title })), { id: 'quiz', title: `ลองทำ ${LESSON_QUIZ_SIZE} ข้อ` }];
}

/**
 * "อ่านไปแล้ว N%": how far down the lesson the reader got, from the sections seen. The quiz
 * counts as one more section, so the bar reaches 100% only at the quiz.
 */
export function readingProgress(doc: LessonDoc, seenSectionIds: Iterable<string>): number {
  const outline = lessonOutline(doc);
  const seen = new Set(seenSectionIds);
  let last = -1;
  outline.forEach((s, i) => {
    if (seen.has(s.id)) last = i;
  });
  return Math.round(((last + 1) / outline.length) * 100);
}

/**
 * "ความเข้าใจ" on a lesson card: the percentage right in the latest ลองทำ quiz of that lesson,
 * or null ("ยังไม่ประเมิน") before the first try. The latest try counts, not the best, so the card
 * follows what the learner knows now.
 */
export function lessonUnderstanding(quizAttempts: { finishedAt: number; correct: number; total: number }[]): number | null {
  let latest: (typeof quizAttempts)[number] | undefined;
  for (const a of quizAttempts) if (a.total > 0 && (!latest || a.finishedAt > latest.finishedAt)) latest = a;
  return latest ? Math.round((latest.correct / latest.total) * 100) : null;
}
