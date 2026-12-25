/**
 * CLI verifier for BeeReady lesson JSON files against Issue #71 (docs/LESSON_GUIDE.md).
 *
 * Modes:
 *   Default (report-only): prints a clear summary plus errors/warnings and exits 0 so legacy
 *                          sample lessons can be audited without breaking CI.
 *   --strict:              exits 1 if ANY error or warning is reported (required for new lessons).
 *
 * Flags:
 *   --dir <path>            Directory of lesson *.json files (default: content/kru/lessons)
 *   --file <path>           Single lesson JSON file to verify
 *   --questions-dir <path>  Directory of question pack *.json files (default: content/kru/questions)
 *   --strict                Fail (exit 1) on any violation or legacy gap
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { LESSON_QUIZ_SIZE, type LessonBlock, type LessonDoc } from '../packages/shared/src/kru/lesson';

export interface QuestionPackItem {
  id: string;
  subjectId?: string;
  topicId?: string;
  prompt?: string;
  choices?: string[];
  answerIndex?: number;
  explanation?: string;
  steps?: string[];
  calc?: string[];
  wrongWhy?: Record<string, string>;
}

interface QuestionPackFile {
  id?: string;
  questions?: QuestionPackItem[];
}

export interface ExtendedLessonDoc extends LessonDoc {
  /** Planned/optional source citations (required for new lessons under --strict). */
  sources?: unknown;
  /** Planned/optional prerequisite lesson IDs. */
  prerequisites?: string[];
  /** Planned/optional full-set linked question IDs. */
  linkedQuestionIds?: string[];
}

export type IssueSeverity = 'error' | 'warning';

export interface LessonIssue {
  lessonId: string;
  file: string;
  severity: IssueSeverity;
  code: string;
  message: string;
  questionId?: string;
}

export interface LessonSummary {
  lessonId: string;
  file: string;
  sections: number;
  blockCounts: Record<string, number>;
  quizCount: number;
  hasGoalLine: boolean;
  hasSources: boolean;
  errors: number;
  warnings: number;
}

export interface LessonValidationResult {
  summaries: LessonSummary[];
  issues: LessonIssue[];
}

export interface LoadedLesson {
  file: string;
  doc: ExtendedLessonDoc;
}

const KNOWN_BLOCK_TYPES = new Set(['paragraph', 'example', 'formula', 'table', 'tip', 'trap', 'list', 'diagram']);
const MAX_TABLE_COLUMNS = 3;
const EXPECTED_CHOICES = 4;

/** Standalone safe-SVG validator for lesson diagram blocks. */
export function checkSafeDiagramSvg(svg: unknown): string[] {
  if (typeof svg !== 'string') return ['must be a string'];
  const trimmed = svg.trim();
  if (!/^<svg(?=[\s>])/i.test(trimmed) || !/<\/svg>$/i.test(trimmed)) {
    return ['must start with <svg and end with </svg>'];
  }
  const reasons: string[] = [];
  let depth = 0;
  let rootClosed = false;
  for (const m of trimmed.matchAll(/<\/?svg(?=[\s/>])[^>]*>/gi)) {
    const tag = m[0];
    if (rootClosed) {
      reasons.push('contains multiple root <svg> elements');
      break;
    }
    if (tag.startsWith('</')) {
      depth -= 1;
      if (depth === 0) rootClosed = true;
      else if (depth < 0) {
        reasons.push('contains unbalanced </svg>');
        break;
      }
    } else if (!tag.endsWith('/>')) {
      depth += 1;
    }
  }
  if (depth !== 0) reasons.push('contains unbalanced <svg> tag');
  if (/<(?:script|foreignObject|iframe|object|embed|link|meta|base)(?=[\s/>])/i.test(trimmed)) {
    reasons.push('contains forbidden element');
  }
  if (/<style\b[^>]*>[\s\S]*?(?:@import|url\s*\(|expression\s*\()/i.test(trimmed)) {
    reasons.push('contains unsafe <style> content');
  }
  if (/(?:^|[\s/])on[a-z]+\s*=/i.test(trimmed)) {
    reasons.push('contains inline event handler attribute');
  }
  if (/(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/i.test(trimmed)) {
    reasons.push('contains unsafe URI scheme');
  }
  for (const m of trimmed.matchAll(/(?:^|[\s/])(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const val = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!val.startsWith('#')) {
      reasons.push(`contains external href "${val}"`);
      break;
    }
  }
  if (/<(?:animate|set)\b[^>]*attributeName\s*=\s*["']?(?:xlink:)?href\b/i.test(trimmed)) {
    reasons.push('animates href attribute');
  }
  return reasons;
}

/** Leftover authoring/tool markers that must never ship inside lessons or quiz items. */
const LEFTOVER_MARKERS: { label: string; pattern: RegExp }[] = [
  { label: 'TODO', pattern: /\bTODO\b/i },
  { label: 'FIXME', pattern: /\bFIXME\b/i },
  { label: 'PLACEHOLDER', pattern: /\bPLACEHOLDER\b/i },
  { label: 'TBD', pattern: /\bTBD\b/i },
  { label: 'LOREM IPSUM', pattern: /\bLOREM\s+IPSUM\b/i },
  { label: 'template bracket [[...]]', pattern: /\[\[[^\]]+\]\]/ },
];

export function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

export function normalizeText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function findLeftoverMarkers(text: string): string[] {
  const found: string[] = [];
  for (const m of LEFTOVER_MARKERS) {
    if (m.pattern.test(text)) found.push(m.label);
  }
  return found;
}

function collectLessonStrings(doc: ExtendedLessonDoc): { path: string; text: string }[] {
  const items: { path: string; text: string }[] = [];
  const push = (path: string, value: unknown) => {
    if (typeof value === 'string' && value.length > 0) items.push({ path, text: value });
  };
  push('title', doc.title);
  push('subtitle', doc.subtitle);
  push('kicker', doc.kicker);
  if (Array.isArray(doc.sections)) {
    doc.sections.forEach((s, si) => {
      if (!s || typeof s !== 'object') return;
      push(`sections[${si}].title`, s.title);
      if (!Array.isArray(s.blocks)) return;
      s.blocks.forEach((b, bi) => {
        if (!b || typeof b !== 'object') return;
        const base = `sections[${si}].blocks[${bi}]`;
        if (b.type === 'table') {
          if (Array.isArray(b.header)) b.header.forEach((h, hi) => push(`${base}.header[${hi}]`, h));
          if (Array.isArray(b.rows)) {
            b.rows.forEach((r, ri) => {
              if (Array.isArray(r)) r.forEach((c, ci) => push(`${base}.rows[${ri}][${ci}]`, c));
            });
          }
        } else if (b.type === 'list') {
          if (Array.isArray(b.items)) b.items.forEach((it, ii) => push(`${base}.items[${ii}]`, it));
        } else if (b.type === 'example') {
          push(`${base}.label`, b.label);
          push(`${base}.text`, b.text);
          push(`${base}.gloss`, b.gloss);
        } else if (b.type === 'diagram') {
          push(`${base}.alt`, b.alt);
          if (Array.isArray(b.calc)) b.calc.forEach((line, ci) => push(`${base}.calc[${ci}]`, line));
        } else {
          push(`${base}.text`, (b as { text?: unknown }).text);
        }
      });
    });
  }
  return items;
}

function hasValidSources(sources: unknown): boolean {
  if (typeof sources === 'string') return sources.trim().length > 0;
  if (Array.isArray(sources)) {
    return (
      sources.length > 0 &&
      sources.every((entry) => {
        if (typeof entry === 'string') return entry.trim().length > 0;
        if (entry && typeof entry === 'object') {
          const obj = entry as Record<string, unknown>;
          return isNonEmptyString(obj.title) || isNonEmptyString(obj.url) || isNonEmptyString(obj.ref);
        }
        return false;
      })
    );
  }
  return false;
}

function validateBlock(
  block: LessonBlock,
  sectionId: string,
  lessonId: string,
  file: string,
  blockCounts: Record<string, number>,
  issues: LessonIssue[],
): void {
  if (!block || typeof block !== 'object') {
    issues.push({ lessonId, file, severity: 'error', code: 'invalid-block', message: `section ${sectionId}: block must be an object` });
    return;
  }
  if (!KNOWN_BLOCK_TYPES.has(block.type)) {
    issues.push({
      lessonId,
      file,
      severity: 'error',
      code: 'unknown-block-type',
      message: `section ${sectionId}: unknown block type "${String((block as { type?: unknown }).type)}"`,
    });
    return;
  }
  blockCounts[block.type] = (blockCounts[block.type] ?? 0) + 1;

  if (block.type === 'table') {
    if (!Array.isArray(block.header) || block.header.length === 0) {
      issues.push({ lessonId, file, severity: 'error', code: 'invalid-table', message: `section ${sectionId}: table missing header` });
    } else {
      if (block.header.length > MAX_TABLE_COLUMNS) {
        issues.push({
          lessonId,
          file,
          severity: 'error',
          code: 'table-too-many-columns',
          message: `section ${sectionId}: compare table has ${block.header.length} columns (max ${MAX_TABLE_COLUMNS})`,
        });
      }
      if (block.header.some((h) => !isNonEmptyString(h))) {
        issues.push({ lessonId, file, severity: 'error', code: 'invalid-table', message: `section ${sectionId}: table header has empty cell` });
      }
    }
    if (!Array.isArray(block.rows) || block.rows.length === 0) {
      issues.push({ lessonId, file, severity: 'error', code: 'invalid-table', message: `section ${sectionId}: table missing rows` });
    } else if (Array.isArray(block.header)) {
      for (const r of block.rows) {
        if (!Array.isArray(r) || r.length !== block.header.length) {
          issues.push({
            lessonId,
            file,
            severity: 'error',
            code: 'invalid-table',
            message: `section ${sectionId}: table row length mismatch (expected ${block.header.length})`,
          });
        }
      }
    }
  } else if (block.type === 'list') {
    if (!Array.isArray(block.items) || block.items.length === 0) {
      issues.push({ lessonId, file, severity: 'error', code: 'empty-list', message: `section ${sectionId}: list has no items` });
    } else if (block.items.some((item) => !isNonEmptyString(item))) {
      issues.push({ lessonId, file, severity: 'error', code: 'empty-list-item', message: `section ${sectionId}: list contains empty item` });
    }
  } else if (block.type === 'diagram') {
    const svg = block.svg;
    if (!svg || typeof svg !== 'object') {
      issues.push({ lessonId, file, severity: 'error', code: 'invalid-diagram', message: `section ${sectionId}: diagram missing svg object` });
    } else {
      for (const variant of ['wide', 'phone'] as const) {
        const problems = checkSafeDiagramSvg(svg[variant]);
        for (const reason of problems) {
          issues.push({
            lessonId,
            file,
            severity: 'error',
            code: reason === 'must be a string' ? 'invalid-diagram' : 'unsafe-diagram-svg',
            message: `section ${sectionId}: diagram.svg.${variant} ${reason}`,
          });
        }
      }
    }
    if (!isNonEmptyString(block.alt)) {
      issues.push({ lessonId, file, severity: 'error', code: 'invalid-diagram', message: `section ${sectionId}: diagram missing alt text` });
    }
    if (block.calc !== undefined && (!Array.isArray(block.calc) || block.calc.some((line) => !isNonEmptyString(line)))) {
      issues.push({ lessonId, file, severity: 'error', code: 'invalid-diagram', message: `section ${sectionId}: diagram calc must be an array of non-empty strings` });
    }
  } else if (!isNonEmptyString((block as { text?: unknown }).text)) {
    issues.push({ lessonId, file, severity: 'error', code: 'empty-block', message: `section ${sectionId}: empty ${block.type} block` });
  }
}

function validateQuizQuestion(
  qId: string,
  q: QuestionPackItem | undefined,
  lessonId: string,
  file: string,
  issues: LessonIssue[],
): void {
  if (!q) {
    issues.push({
      lessonId,
      file,
      severity: 'error',
      code: 'missing-quiz-question',
      questionId: qId,
      message: `quiz question "${qId}" not found in question packs`,
    });
    return;
  }

  if (!isNonEmptyString(q.prompt)) {
    issues.push({ lessonId, file, severity: 'error', code: 'empty-question-prompt', questionId: qId, message: 'question prompt is empty' });
  }

  if (!Array.isArray(q.choices) || q.choices.length !== EXPECTED_CHOICES) {
    issues.push({
      lessonId,
      file,
      severity: 'error',
      code: 'wrong-choice-count',
      questionId: qId,
      message: `expected ${EXPECTED_CHOICES} choices, found ${Array.isArray(q.choices) ? q.choices.length : 0}`,
    });
  } else {
    if (q.choices.some((c) => !isNonEmptyString(c))) {
      issues.push({ lessonId, file, severity: 'error', code: 'empty-choice', questionId: qId, message: 'choice text must be non-empty' });
    }
    const seen = new Set<string>();
    for (const c of q.choices) {
      if (typeof c !== 'string') continue;
      const norm = normalizeText(c);
      if (seen.has(norm)) {
        issues.push({
          lessonId,
          file,
          severity: 'error',
          code: 'duplicate-choice',
          questionId: qId,
          message: `duplicate choice "${c}"`,
        });
      }
      seen.add(norm);
    }
  }

  if (
    typeof q.answerIndex !== 'number' ||
    !Number.isInteger(q.answerIndex) ||
    q.answerIndex < 0 ||
    (Array.isArray(q.choices) && q.answerIndex >= q.choices.length)
  ) {
    issues.push({
      lessonId,
      file,
      severity: 'error',
      code: 'invalid-answer-index',
      questionId: qId,
      message: `invalid answerIndex "${String(q.answerIndex)}"`,
    });
  }

  if (!isNonEmptyString(q.explanation)) {
    issues.push({
      lessonId,
      file,
      severity: 'error',
      code: 'missing-explanation',
      questionId: qId,
      message: 'quiz question missing non-empty explanation (เฉลย)',
    });
  }

  // Wrong-choice breakdown is strongly recommended for the 5-page A4 เฉลย table.
  const hasWrongWhy = q.wrongWhy && typeof q.wrongWhy === 'object' && Object.keys(q.wrongWhy).length > 0;
  if (!hasWrongWhy) {
    issues.push({
      lessonId,
      file,
      severity: 'warning',
      code: 'missing-wrong-why',
      questionId: qId,
      message: 'quiz question has no wrongWhy breakdown for เฉลย table',
    });
  }

  // Check leftover markers in question fields.
  const fields: { name: string; value: unknown }[] = [
    { name: 'prompt', value: q.prompt },
    { name: 'explanation', value: q.explanation },
    ...(Array.isArray(q.choices) ? q.choices.map((c, i) => ({ name: `choices[${i}]`, value: c })) : []),
    ...(Array.isArray(q.steps) ? q.steps.map((s, i) => ({ name: `steps[${i}]`, value: s })) : []),
  ];
  for (const f of fields) {
    if (typeof f.value !== 'string') continue;
    for (const marker of findLeftoverMarkers(f.value)) {
      issues.push({
        lessonId,
        file,
        severity: 'error',
        code: 'leftover-marker',
        questionId: qId,
        message: `leftover marker "${marker}" in ${f.name}`,
      });
    }
  }
}

export function validateLesson(
  loaded: LoadedLesson,
  questionsById: ReadonlyMap<string, QuestionPackItem>,
): { summary: LessonSummary; issues: LessonIssue[] } {
  const { file, doc } = loaded;
  const lessonId = doc && typeof doc.id === 'string' && doc.id.trim() ? doc.id.trim() : basename(file, '.json');
  const issues: LessonIssue[] = [];
  const blockCounts: Record<string, number> = {};

  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    issues.push({ lessonId, file, severity: 'error', code: 'invalid-lesson', message: 'lesson JSON must be an object' });
    return {
      summary: { lessonId, file, sections: 0, blockCounts, quizCount: 0, hasGoalLine: false, hasSources: false, errors: 1, warnings: 0 },
      issues,
    };
  }

  if (!isNonEmptyString(doc.id)) {
    issues.push({ lessonId, file, severity: 'error', code: 'missing-id', message: 'missing id' });
  }
  if (!isNonEmptyString(doc.title)) {
    issues.push({ lessonId, file, severity: 'error', code: 'missing-title', message: 'missing title' });
  }

  // Element 0: Goal line (subtitle)
  const hasGoalLine = isNonEmptyString(doc.subtitle);
  if (!hasGoalLine) {
    issues.push({ lessonId, file, severity: 'error', code: 'missing-goal-line', message: 'missing goal line (subtitle)' });
  }

  // Sections and structured blocks
  const sections = Array.isArray(doc.sections) ? doc.sections : [];
  if (sections.length === 0) {
    issues.push({ lessonId, file, severity: 'error', code: 'no-sections', message: 'lesson must have at least one section' });
  }
  const seenSectionIds = new Set<string>();
  for (const s of sections) {
    if (!s || typeof s !== 'object') {
      issues.push({ lessonId, file, severity: 'error', code: 'invalid-section', message: 'section must be an object' });
      continue;
    }
    const sid = isNonEmptyString(s.id) ? s.id : '(empty)';
    if (!isNonEmptyString(s.id) || seenSectionIds.has(s.id)) {
      issues.push({ lessonId, file, severity: 'error', code: 'duplicate-section-id', message: `section id "${sid}" missing or repeated` });
    }
    seenSectionIds.add(sid);
    if (!isNonEmptyString(s.title)) {
      issues.push({ lessonId, file, severity: 'error', code: 'missing-section-title', message: `section ${sid}: missing title` });
    }
    if (!Array.isArray(s.blocks) || s.blocks.length === 0) {
      issues.push({ lessonId, file, severity: 'error', code: 'empty-section', message: `section ${sid}: must have at least one block` });
      continue;
    }
    for (const b of s.blocks) {
      validateBlock(b, sid, lessonId, file, blockCounts, issues);
    }
  }

  // Recommended structured elements for #71 (warn for legacy gaps, fail under --strict).
  const recommendedBlocks: { type: LessonBlock['type']; label: string }[] = [
    { type: 'formula', label: 'formula/rule box (element 2)' },
    { type: 'list', label: 'numbered steps / 3-line summary (elements 3 & 10)' },
    { type: 'example', label: 'worked example (element 4)' },
    { type: 'trap', label: 'trap box / จุดระวัง (element 5)' },
    { type: 'tip', label: 'memory hook / ทริก (element 6)' },
    { type: 'table', label: 'compare table (element 8)' },
  ];
  for (const req of recommendedBlocks) {
    if (!blockCounts[req.type]) {
      issues.push({
        lessonId,
        file,
        severity: 'warning',
        code: `missing-element-${req.type}`,
        message: `missing recommended block "${req.type}" — ${req.label}`,
      });
    }
  }

  // Sources note (planned/optional field in LessonDoc; required for new lessons under --strict).
  const hasSources = hasValidSources(doc.sources);
  if (!hasSources) {
    issues.push({
      lessonId,
      file,
      severity: 'warning',
      code: 'missing-sources',
      message: 'missing sources citation (planned optional field — verify against official sources and record sources[])',
    });
  }

  // Quiz rules: when quiz is present, count must be exactly LESSON_QUIZ_SIZE (5).
  const hasQuizField = doc.quiz !== undefined && doc.quiz !== null;
  const quizIds = Array.isArray(doc.quiz) ? doc.quiz : [];
  if (hasQuizField) {
    if (!Array.isArray(doc.quiz)) {
      issues.push({ lessonId, file, severity: 'error', code: 'invalid-quiz', message: 'quiz must be an array of question ids' });
    } else {
      if (quizIds.length !== LESSON_QUIZ_SIZE) {
        issues.push({
          lessonId,
          file,
          severity: 'error',
          code: 'wrong-quiz-count',
          message: `quiz must have exactly ${LESSON_QUIZ_SIZE} questions, found ${quizIds.length}`,
        });
      }
      const seenQuiz = new Set<string>();
      for (const qId of quizIds) {
        if (!isNonEmptyString(qId)) {
          issues.push({ lessonId, file, severity: 'error', code: 'invalid-quiz-id', message: 'quiz entry must be a non-empty string' });
          continue;
        }
        if (seenQuiz.has(qId)) {
          issues.push({ lessonId, file, severity: 'error', code: 'duplicate-quiz-id', questionId: qId, message: `quiz repeats question "${qId}"` });
          continue;
        }
        seenQuiz.add(qId);
        // Only cross-check question details when question packs are loaded/provided.
        if (questionsById.size > 0) {
          validateQuizQuestion(qId, questionsById.get(qId), lessonId, file, issues);
        }
      }
    }
  } else {
    issues.push({
      lessonId,
      file,
      severity: 'warning',
      code: 'missing-quiz',
      message: `missing quiz field (expected ${LESSON_QUIZ_SIZE} questions for ลองทำ)`,
    });
  }

  // Leftover tool/authoring markers inside lesson text.
  for (const field of collectLessonStrings(doc)) {
    for (const marker of findLeftoverMarkers(field.text)) {
      issues.push({
        lessonId,
        file,
        severity: 'error',
        code: 'leftover-marker',
        message: `leftover marker "${marker}" in ${field.path}`,
      });
    }
  }

  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.filter((i) => i.severity === 'warning').length;
  return {
    summary: {
      lessonId,
      file,
      sections: sections.length,
      blockCounts,
      quizCount: quizIds.length,
      hasGoalLine,
      hasSources,
      errors,
      warnings,
    },
    issues,
  };
}

export function validateLessons(
  lessons: LoadedLesson[],
  questionsById: ReadonlyMap<string, QuestionPackItem> = new Map(),
): LessonValidationResult {
  const summaries: LessonSummary[] = [];
  const issues: LessonIssue[] = [];
  for (const loaded of lessons) {
    const res = validateLesson(loaded, questionsById);
    summaries.push(res.summary);
    issues.push(...res.issues);
  }
  return { summaries, issues };
}

export function loadLessonsFromDir(dir: string): LoadedLesson[] {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  return files.map((file) => {
    const full = resolve(dir, file);
    const raw = readFileSync(full, 'utf8');
    return { file, doc: JSON.parse(raw) as ExtendedLessonDoc };
  });
}

export function loadQuestionsMapFromDir(dir: string): Map<string, QuestionPackItem> {
  const map = new Map<string, QuestionPackItem>();
  if (!existsSync(dir)) return map;
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  for (const file of files) {
    const full = resolve(dir, file);
    const pack = JSON.parse(readFileSync(full, 'utf8')) as QuestionPackFile;
    for (const q of Array.isArray(pack.questions) ? pack.questions : []) {
      if (q && typeof q.id === 'string') map.set(q.id, q);
    }
  }
  return map;
}

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : undefined;
}

function main() {
  const strict = process.argv.includes('--strict');
  const fileArg = getArgValue('--file');
  const dirArg = getArgValue('--dir');
  const questionsDir = resolve(getArgValue('--questions-dir') ?? resolve(process.cwd(), 'content/kru/questions'));

  const lessons: LoadedLesson[] = fileArg
    ? [{ file: basename(fileArg), doc: JSON.parse(readFileSync(resolve(fileArg), 'utf8')) as ExtendedLessonDoc }]
    : loadLessonsFromDir(resolve(dirArg ?? resolve(process.cwd(), 'content/kru/lessons')));

  const questionsById = loadQuestionsMapFromDir(questionsDir);
  const result = validateLessons(lessons, questionsById);

  console.log(`Lesson Guide Verification (Issue #71) — mode: ${strict ? 'strict' : 'report-only'}`);
  console.log('----------------------------------------------------------------');
  let totalErrors = 0;
  let totalWarnings = 0;
  for (const s of result.summaries) {
    totalErrors += s.errors;
    totalWarnings += s.warnings;
    console.log(
      `  ${s.lessonId.padEnd(20)} sections=${s.sections}  quiz=${s.quizCount}  goal=${s.hasGoalLine ? 'yes' : 'NO'}  sources=${s.hasSources ? 'yes' : 'no'}  ` +
        `errors=${s.errors}  warnings=${s.warnings}`,
    );
  }
  console.log(`Total: ${result.summaries.length} lesson(s), ${totalErrors} error(s), ${totalWarnings} warning(s)`);

  if (result.issues.length > 0) {
    console.log('\nFindings:');
    for (const issue of result.issues) {
      const loc = issue.questionId ? `${issue.lessonId}/${issue.questionId}` : issue.lessonId;
      console.log(`  [${issue.severity.toUpperCase()}] [${issue.code}] ${loc}: ${issue.message}`);
    }
  }

  if (strict && result.issues.length > 0) {
    console.error(`\nSTRICT FAILED (${totalErrors} error(s), ${totalWarnings} warning(s))`);
    process.exit(1);
  }

  if (result.issues.length === 0) {
    console.log('\nPASS (0 errors, 0 warnings)');
  } else {
    console.log(`\nREPORT COMPLETE (exit 0 in report-only mode; rerun with --strict to enforce all #71 rules)`);
  }
}

if (import.meta.main) {
  main();
}
