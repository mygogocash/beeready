/**
 * Lesson text (the knowledge page): a small structured format, so the same lesson renders on
 * desktop, phone and the iPad paper view, and editors can write it in the admin later.
 *
 * Inline text may use **bold** (the same markup as question prompts, see splitHighlights).
 * A lesson ends with the ลองทำ quiz: always exactly LESSON_QUIZ_SIZE questions. The quiz questions
 * live in the lesson's question pack with their answers (server only); the doc only names them.
 */

import { validateSafeSvg } from './svg-sanitize';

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
  /** A warning/trap callout box ("จุดระวัง / ข้อสอบชอบหลอก"). */
  | { type: 'trap'; text: string }
  | { type: 'list'; items: string[] }
  /** A worked-example diagram (series arcs, difference pyramid) as SVG, wide and phone layouts, with its คำนวณ lines. */
  | { type: 'diagram'; svg: DiagramSvg; alt: string; calc?: string[] };

/** One diagram drawn twice: a 720px-wide layout and a 320px phone layout (approved BR diagram style). */
export interface DiagramSvg {
  wide: string;
  phone: string;
}

/**
 * A reference the lesson was written from (a law with its year and sections, an official page).
 * Shown small and gray at the very end of the lesson. Lessons written fully in our own words have none.
 */
export interface LessonSource {
  /** "พ.ร.บ.วิธีปฏิบัติราชการทางปกครอง พ.ศ. 2539" */
  title: string;
  /** What was used from it, e.g. "มาตรา 13, 30, 37, 40" */
  note?: string;
  /** An https link to the official text, when a stable one exists. */
  url?: string;
}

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
  /** Where the lesson's facts come from, shown closed and small at the very bottom of the page. */
  sources?: LessonSource[];
}

const BLOCK_TYPES = new Set(['paragraph', 'example', 'formula', 'table', 'tip', 'trap', 'list', 'diagram']);

/** Problems in a lesson doc (empty when fine). */
export function validateLesson(doc: LessonDoc): string[] {
  if (!doc || typeof doc !== 'object') return ['invalid lesson'];
  const errors: string[] = [];
  if (!doc.id || typeof doc.id !== 'string') errors.push('missing id');
  if (typeof doc.version !== 'number' || !Number.isInteger(doc.version) || doc.version <= 0) {
    errors.push('version must be a positive integer');
  }
  if (typeof doc.title !== 'string' || !doc.title.trim()) errors.push('missing title');
  if (typeof doc.subtitle !== 'string' || !doc.subtitle.trim()) errors.push('missing subtitle');
  if (doc.kicker !== undefined && (typeof doc.kicker !== 'string' || !doc.kicker.trim())) {
    errors.push('kicker must be a non-empty string');
  }
  if (!Array.isArray(doc.sections) || doc.sections.length === 0) errors.push('no sections');
  const sectionIds = new Set<string>();
  for (const s of Array.isArray(doc.sections) ? doc.sections : []) {
    if (!s || typeof s !== 'object') {
      errors.push('invalid section');
      continue;
    }
    if (!s.id || typeof s.id !== 'string' || sectionIds.has(s.id)) errors.push(`section id ${s.id || '(empty)'} missing or repeated`);
    sectionIds.add(s.id);
    if (typeof s.title !== 'string' || !s.title.trim()) errors.push(`section ${s.id}: missing title`);
    if (!Array.isArray(s.blocks) || !s.blocks.length) errors.push(`section ${s.id}: no blocks`);
    for (const b of Array.isArray(s.blocks) ? s.blocks : []) {
      if (!b || typeof b !== 'object') {
        errors.push(`section ${s.id}: invalid block`);
        continue;
      }
      if (!BLOCK_TYPES.has(b.type)) {
        errors.push(`section ${s.id}: unknown block type ${(b as { type: string }).type}`);
        continue;
      }
      if (b.type === 'table') {
        if (!Array.isArray(b.header) || !b.header.length) errors.push(`section ${s.id}: table without header`);
        else if (b.header.some((h) => typeof h !== 'string' || !h.trim())) {
          errors.push(`section ${s.id}: table header must contain non-empty strings`);
        }
        if (!Array.isArray(b.rows)) {
          errors.push(`section ${s.id}: table missing rows`);
        } else if (Array.isArray(b.header)) {
          for (const r of b.rows) {
            if (!Array.isArray(r) || r.length !== b.header.length) {
              errors.push(`section ${s.id}: table row has ${Array.isArray(r) ? r.length : 'invalid'} cells, header has ${b.header.length}`);
            } else if (r.some((c) => typeof c !== 'string')) {
              errors.push(`section ${s.id}: table row cells must be strings`);
            }
          }
        }
      } else if (b.type === 'list') {
        if (!Array.isArray(b.items) || !b.items.length) errors.push(`section ${s.id}: empty list`);
        else if (b.items.some((item) => typeof item !== 'string' || !item.trim())) {
          errors.push(`section ${s.id}: list items must be non-empty strings`);
        }
      } else if (b.type === 'diagram') {
        if (!b.svg || typeof b.svg.wide !== 'string' || typeof b.svg.phone !== 'string') {
          errors.push(`section ${s.id}: diagram needs wide and phone svg`);
        } else {
          for (const err of validateSafeSvg(b.svg.wide)) errors.push(`section ${s.id}: diagram wide svg: ${err}`);
          for (const err of validateSafeSvg(b.svg.phone)) errors.push(`section ${s.id}: diagram phone svg: ${err}`);
        }
        if (typeof b.alt !== 'string' || !b.alt.trim()) errors.push(`section ${s.id}: diagram without alt text`);
        if (b.calc !== undefined && (!Array.isArray(b.calc) || b.calc.some((l) => typeof l !== 'string' || !l.trim()))) {
          errors.push(`section ${s.id}: diagram calc lines must be non-empty strings`);
        }
      } else {
        if (b.type === 'example') {
          if (b.label !== undefined && (typeof b.label !== 'string' || !b.label.trim())) {
            errors.push(`section ${s.id}: example label must be a non-empty string`);
          }
          if (b.gloss !== undefined && (typeof b.gloss !== 'string' || !b.gloss.trim())) {
            errors.push(`section ${s.id}: example gloss must be a non-empty string`);
          }
        }
        if (typeof b.text !== 'string' || !b.text.trim()) {
          errors.push(`section ${s.id}: empty ${b.type}`);
        }
      }
    }
  }
  if (doc.sources !== undefined) {
    if (!Array.isArray(doc.sources)) errors.push('sources must be a list');
    else
      for (const src of doc.sources) {
        if (!src || typeof src.title !== 'string' || !src.title.trim()) errors.push('source without title');
        else if (src.note !== undefined && (typeof src.note !== 'string' || !src.note.trim())) errors.push(`source ${src.title}: empty note`);
        else if (src.url !== undefined && (typeof src.url !== 'string' || !/^https:\/\/[^\s]+$/.test(src.url))) errors.push(`source ${src.title}: url must be https`);
      }
  }
  const quiz = Array.isArray(doc.quiz) ? doc.quiz : null;
  if (!quiz || quiz.length !== LESSON_QUIZ_SIZE) errors.push(`quiz must have ${LESSON_QUIZ_SIZE} questions, has ${quiz?.length ?? 0}`);
  if (quiz && quiz.some((q) => typeof q !== 'string' || !q.trim())) errors.push('quiz entries must be non-empty strings');
  if (quiz && new Set(quiz).size !== quiz.length) errors.push('quiz repeats a question');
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
  return outline.length > 0 ? Math.round(((last + 1) * 100) / outline.length) : 0;
}

/**
 * "ความเข้าใจ" on a lesson card: the percentage right in the latest ลองทำ quiz of that lesson,
 * or null ("ยังไม่ประเมิน") before the first try. The latest try counts, not the best, so the card
 * follows what the learner knows now.
 */
export function lessonUnderstanding(quizAttempts: { finishedAt: number; correct: number; total: number }[]): number | null {
  let latest: (typeof quizAttempts)[number] | undefined;
  for (const a of quizAttempts) if (a.total > 0 && (!latest || a.finishedAt > latest.finishedAt)) latest = a;
  return latest ? Math.round((latest.correct * 100) / latest.total) : null;
}
