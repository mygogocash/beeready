import type { KeyedQuestion } from '../content';
import type { KruLessonInfo, KruLessonTier, KruPartId, KruSetInfo } from './catalog';
import { KRU_CATALOG } from './catalog-data';
import { LESSON_QUIZ_SIZE, type LessonBlock, type LessonDoc, type LessonSection, validateLesson } from './lesson';
import { type KruMajorId, kruMajorByCode } from './majors';
import { KRU_LESSON_SLUG_RE, type KruR2LessonFile, type KruR2TrackShard } from './r2-schema';

/**
 * Pure deterministic converter from Google Drive `rag_curriculum_chunks.jsonl` rows
 * (clean Thai Markdown covering all 44 PreStudy, Textbook, and Visual Atlas books)
 * into BeeReady structured `LessonDoc` + `KruLessonInfo` payloads ready for private R2
 * and Payload Admin CMS import.
 *
 * Intentionally NOT re-exported from `packages/shared/src/kru/index.ts` so it stays
 * out of the browser bundle (mirroring `drive-mapper.ts`).
 */

export type DriveCurriculumTier =
  | 'core_prestudy'
  | 'core_textbook'
  | 'major_prestudy'
  | 'major_textbook'
  | 'visual_atlas';

export interface DriveCurriculumChunk {
  chunk_id: string;
  doc_id: string;
  doc_title: string;
  doc_tier: DriveCurriculumTier;
  exam_part: string;
  category_id: string;
  major_code: string | null;
  major_slug: string | null;
  major_name_th: string | null;
  section_index: number;
  section_title: string;
  est_tokens?: number;
  key_terms?: string[];
  content_markdown: string;
  source_drive_file_id?: string;
  source_drive_url?: string;
}

export interface DriveLessonError {
  line?: number;
  docId?: string;
  chunkId?: string;
  field?: string;
  message: string;
}

export interface DriveLessonValidationResult<T> {
  ok: true;
  value: T;
}

export interface DriveLessonValidationFailure {
  ok: false;
  errors: DriveLessonError[];
}

export interface DriveDocTarget {
  id: string;
  partId: KruPartId;
  subjectId: string;
  topicIds: string[];
  tier: KruLessonTier;
  majorId?: KruMajorId;
  order: number;
  kicker: string;
}

const VALID_DOC_TIERS = new Set<string>([
  'core_prestudy',
  'core_textbook',
  'major_prestudy',
  'major_textbook',
  'visual_atlas',
]);

const CORE_DOC_TARGETS: Readonly<Record<string, DriveDocTarget>> = {
  // Core PreStudy (5)
  prestudy_core_00_brain_science: {
    id: 'a-an-prestudy-brain',
    partId: 'a',
    subjectId: 'a-analysis',
    topicIds: ['a-analysis-logic'],
    tier: 'prestudy',
    order: 20,
    kicker: 'ปูพื้นฐาน · เทคนิคจัดสมอง',
  },
  prestudy_core_01_part_a_analytical_thai: {
    id: 'a-an-prestudy-analytical',
    partId: 'a',
    subjectId: 'a-analysis',
    topicIds: ['a-analysis-series', 'a-analysis-math', 'a-analysis-conditions', 'a-analysis-summary'],
    tier: 'prestudy',
    order: 21,
    kicker: 'ปูพื้นฐาน · คิดวิเคราะห์และไทย',
  },
  prestudy_core_02_part_a_english_law: {
    id: 'a-en-prestudy-english-law',
    partId: 'a',
    subjectId: 'a-english',
    topicIds: ['a-english-grammar', 'a-english-reading', 'a-english-vocab', 'a-english-conversation'],
    tier: 'prestudy',
    order: 22,
    kicker: 'ปูพื้นฐาน · อังกฤษและกฎหมาย',
  },
  prestudy_core_03_part_b_pedagogy_law: {
    id: 'b-teaching-prestudy-pedagogy',
    partId: 'b',
    subjectId: 'b-teaching',
    topicIds: ['b-teaching-curriculum', 'b-teaching-psychology', 'b-teaching-assessment'],
    tier: 'prestudy',
    order: 10,
    kicker: 'ปูพื้นฐาน · วิชาชีพครู',
  },
  prestudy_core_04_part_c_interview_demo: {
    id: 'c-sjt-prestudy-interview',
    partId: 'c',
    subjectId: 'c-sjt',
    topicIds: ['c-sjt-ethics', 'c-sjt-demo'],
    tier: 'prestudy',
    order: 10,
    kicker: 'ปูพื้นฐาน · สัมภาษณ์และสาธิต',
  },

  // Core Textbooks (5)
  core_textbook_00_plan: {
    id: 'a-an-textbook-plan',
    partId: 'a',
    subjectId: 'a-analysis',
    topicIds: ['a-analysis-logic'],
    tier: 'textbook',
    order: 30,
    kicker: 'ตำราเต็ม · แผนพิชิต 500 คะแนน',
  },
  core_textbook_01_part_a_analytical_thai: {
    id: 'a-an-textbook-analytical',
    partId: 'a',
    subjectId: 'a-analysis',
    topicIds: [
      'a-analysis-series',
      'a-analysis-math',
      'a-analysis-conditions',
      'a-analysis-summary',
      'a-analysis-inequalities',
      'a-analysis-tables',
      'a-analysis-logic',
    ],
    tier: 'textbook',
    order: 31,
    kicker: 'ตำราเต็ม · คิดวิเคราะห์และไทย',
  },
  core_textbook_02_part_a_english_law: {
    id: 'a-gt-textbook-english-law',
    partId: 'a',
    subjectId: 'a-teacher',
    topicIds: ['a-teacher-admin', 'a-teacher-governance', 'a-teacher-procedure', 'a-teacher-conduct'],
    tier: 'textbook',
    order: 32,
    kicker: 'ตำราเต็ม · อังกฤษและกฎหมายข้าราชการ',
  },
  core_textbook_03_part_b_pedagogy_law: {
    id: 'b-law-textbook-pedagogy-law',
    partId: 'b',
    subjectId: 'b-law',
    topicIds: ['b-law-education'],
    tier: 'textbook',
    order: 20,
    kicker: 'ตำราเต็ม · วิชาชีพครูและกฎหมายการศึกษา',
  },
  core_textbook_04_part_c_interview_demo: {
    id: 'c-sjt-textbook-interview',
    partId: 'c',
    subjectId: 'c-sjt',
    topicIds: ['c-sjt-ethics', 'c-sjt-demo'],
    tier: 'textbook',
    order: 20,
    kicker: 'ตำราเต็ม · ภาค ค.',
  },

  // Visual Atlases (6)
  visual_01_brain_part_a: {
    id: 'a-an-atlas-part-a',
    partId: 'a',
    subjectId: 'a-analysis',
    topicIds: ['a-analysis-series', 'a-analysis-logic'],
    tier: 'atlas',
    order: 40,
    kicker: 'แผนภาพสรุป · ภาค ก.',
  },
  visual_02_part_b_c: {
    id: 'b-teaching-atlas-part-bc',
    partId: 'b',
    subjectId: 'b-teaching',
    topicIds: ['b-teaching-curriculum', 'b-teaching-assessment'],
    tier: 'atlas',
    order: 15,
    kicker: 'แผนภาพสรุป · ภาค ข. และ ค.',
  },
  visual_03_stem_engineering: {
    id: 'b-major-atlas-stem',
    partId: 'b',
    subjectId: 'b-major',
    topicIds: ['b-major-stem', 'b-major-02', 'b-major-03', 'b-major-06', 'b-major-14'],
    tier: 'atlas',
    order: 71,
    kicker: 'แผนภาพสรุป · กลุ่ม STEM',
  },
  visual_04_languages: {
    id: 'b-major-atlas-languages',
    partId: 'b',
    subjectId: 'b-major',
    topicIds: ['b-major-humanities', 'b-major-01', 'b-major-04', 'b-major-11', 'b-major-12'],
    tier: 'atlas',
    order: 72,
    kicker: 'แผนภาพสรุป · กลุ่มภาษา',
  },
  visual_05_social_early_special: {
    id: 'b-major-atlas-social-early',
    partId: 'b',
    subjectId: 'b-major',
    topicIds: ['b-major-early', 'b-major-05', 'b-major-07', 'b-major-10'],
    tier: 'atlas',
    order: 73,
    kicker: 'แผนภาพสรุป · สังคม ปฐมวัย การศึกษาพิเศษ',
  },
  visual_06_pe_arts_music_vocational: {
    id: 'b-major-atlas-arts-vocational',
    partId: 'b',
    subjectId: 'b-major',
    topicIds: ['b-major-08', 'b-major-09', 'b-major-13'],
    tier: 'atlas',
    order: 74,
    kicker: 'แผนภาพสรุป · พลศึกษา ศิลปะ ดนตรี การงาน',
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Validates one JSONL row from `rag_curriculum_chunks.jsonl`. */
export function validateDriveCurriculumChunk(
  raw: unknown,
  meta: { line?: number } = {},
): DriveLessonValidationResult<DriveCurriculumChunk> | DriveLessonValidationFailure {
  const line = meta.line;
  const errors: DriveLessonError[] = [];

  if (!isRecord(raw)) {
    return {
      ok: false,
      errors: [{ line, message: 'chunk record must be a JSON object' }],
    };
  }

  const docId = typeof raw.doc_id === 'string' ? raw.doc_id.trim() : undefined;
  const chunkId = typeof raw.chunk_id === 'string' ? raw.chunk_id.trim() : undefined;
  const push = (field: string, message: string) => errors.push({ line, docId, chunkId, field, message });

  for (const field of ['chunk_id', 'doc_id', 'doc_title', 'doc_tier', 'exam_part', 'category_id', 'section_title', 'content_markdown'] as const) {
    if (!isNonEmptyString(raw[field])) {
      push(field, `${field} must be a non-empty string`);
    }
  }

  if (isNonEmptyString(raw.doc_tier) && !VALID_DOC_TIERS.has(raw.doc_tier.trim())) {
    push('doc_tier', `unknown doc_tier: ${raw.doc_tier}`);
  }

  if (typeof raw.section_index !== 'number' || !Number.isInteger(raw.section_index) || raw.section_index < 0) {
    push('section_index', `section_index must be a non-negative integer (got ${String(raw.section_index)})`);
  }

  if (raw.major_code !== undefined && raw.major_code !== null && typeof raw.major_code !== 'string') {
    push('major_code', 'major_code must be a string or null');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      chunk_id: (raw.chunk_id as string).trim(),
      doc_id: (raw.doc_id as string).trim(),
      doc_title: (raw.doc_title as string).trim(),
      doc_tier: (raw.doc_tier as string).trim() as DriveCurriculumTier,
      exam_part: (raw.exam_part as string).trim(),
      category_id: (raw.category_id as string).trim(),
      major_code: typeof raw.major_code === 'string' && raw.major_code.trim() ? raw.major_code.trim() : null,
      major_slug: typeof raw.major_slug === 'string' && raw.major_slug.trim() ? raw.major_slug.trim() : null,
      major_name_th: typeof raw.major_name_th === 'string' && raw.major_name_th.trim() ? raw.major_name_th.trim() : null,
      section_index: raw.section_index as number,
      section_title: (raw.section_title as string).trim(),
      ...(typeof raw.est_tokens === 'number' ? { est_tokens: raw.est_tokens } : {}),
      ...(Array.isArray(raw.key_terms) ? { key_terms: raw.key_terms.filter((k): k is string => typeof k === 'string') } : {}),
      content_markdown: raw.content_markdown as string,
      ...(typeof raw.source_drive_file_id === 'string' ? { source_drive_file_id: raw.source_drive_file_id } : {}),
      ...(typeof raw.source_drive_url === 'string' ? { source_drive_url: raw.source_drive_url } : {}),
    },
  };
}

/** Resolves a Drive document to its BeeReady lesson slug, part, subject, topicIds, tier, and order. */
export function resolveDriveDocTarget(docId: string, docTier: DriveCurriculumTier, majorCode: string | null): DriveDocTarget | undefined {
  const core = Object.hasOwn(CORE_DOC_TARGETS, docId) ? CORE_DOC_TARGETS[docId] : undefined;
  if (core) return core;

  if ((docTier === 'major_prestudy' || docTier === 'major_textbook') && majorCode) {
    const major = kruMajorByCode(majorCode);
    if (!major) return undefined;
    const num = Number.parseInt(major.id.replace('major-', ''), 10);
    const offset = Number.isInteger(num) ? num : 99;
    if (docTier === 'major_prestudy') {
      return {
        id: `b-${major.id}-prestudy`,
        partId: 'b',
        subjectId: 'b-major',
        majorId: major.id,
        topicIds: [`b-${major.id}`],
        tier: 'prestudy',
        order: 30 + offset,
        kicker: `ปูพื้นฐาน · วิชาเอก${major.shortTitle}`,
      };
    }
    return {
      id: `b-${major.id}-textbook`,
      partId: 'b',
      subjectId: 'b-major',
      majorId: major.id,
      topicIds: [`b-${major.id}`],
      tier: 'textbook',
      order: 50 + offset,
      kicker: `ตำราเต็ม · วิชาเอก${major.shortTitle}`,
    };
  }

  return undefined;
}

/**
 * Normalizes inline markdown while preserving `**bold**` (rendered by `KruRichText` and `richText`).
 * - Unwraps inline code backticks (`x` -> x)
 * - Unwraps single-asterisk italics (*text* -> text) without touching **bold**
 * - Strips empty brackets/excess spaces
 */
export function cleanInlineMarkdown(input: string): string {
  let out = input.replace(/`([^`\n]+)`/g, '$1');
  // Protect **bold** tokens before unwrapping single-asterisk *italics*.
  const bolds: string[] = [];
  out = out.replace(/\*\*([^*\n]+?)\*\*/g, (_m, inner: string) => {
    const idx = bolds.length;
    bolds.push(inner.trim());
    return `\u0000B${idx}\u0000`;
  });
  out = out.replace(/\*([^*\n]+?)\*/g, '$1');
  out = out.replace(/\u0000B(\d+)\u0000/g, (_m, idxStr: string) => {
    const inner = bolds[Number(idxStr)] ?? '';
    return inner ? `**${inner}**` : '';
  });
  return out.replace(/[ \t]+/g, ' ').trim();
}

function stripPlainMarkdown(input: string): string {
  return cleanInlineMarkdown(input).replace(/\*\*/g, '').trim();
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function isTableSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells = inner.split('|').map((c) => c.trim());
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => cleanInlineMarkdown(c.trim()));
}

function normalizeTableRow(row: string[], width: number): string[] {
  if (row.length === width) return row.map((c) => c || '-');
  if (row.length < width) {
    return [...row.map((c) => c || '-'), ...Array.from({ length: width - row.length }, () => '-')];
  }
  const head = row.slice(0, width - 1).map((c) => c || '-');
  const tail = row.slice(width - 1).filter(Boolean).join(' / ') || '-';
  return [...head, tail];
}

const TRAP_KEYWORDS = /(กับดัก|ข้อควรระวัง|จุดระวัง|ข้อสอบชอบหลอก|ระวัง\s*!|ระวังสับสน|ห้ามนำ)/;
const TRAP_PREFIX = /^\s*(?:\*\*)?(?:กับดัก|จุดระวัง|ข้อควรระวัง|ระวัง)/;
const TIP_PREFIX = /^\s*(?:\*\*)?(?:ทริก|สูตรลัด|เทคนิค|จำง่าย|หลักจำ|คีย์เวิร์ด)/;
const EXAMPLE_PREFIX = /^\s*(?:\*\*)?(?:ตัวอย่าง|โจทย์ตัวอย่าง|กรณีศึกษา)/;
const BULLET_LINE = /^\s*[-*•]\s+(.*)$/;
const NUMBERED_LINE = /^\s*\d+[.)]\s+(.*)$/;
const IMAGE_CAPTION_LINE = /^\*(?:\[ภาพประกอบ\/กราฟ\]\s*|ภาพที่\s+)(.+?)\*$/;
const VISUAL_DIAGRAM_LINE = /^\*\*\[Visual Diagram:\s*(.+?)\]\*\*$/i;

function classifyCalloutOrParagraph(text: string): LessonBlock {
  const cleaned = cleanInlineMarkdown(text);
  if (cleaned.length <= 160 && !cleaned.includes('\n') && cleaned.includes('=')) {
    const hasMath = /[+\-×/÷%^√]/.test(cleaned) || /^\s*(?:\*\*)?สูตร/.test(cleaned);
    // Avoid classifying simple prose definitions like "A = ช่วยเหลือ" unless it looks mathematical or a formula.
    if (hasMath) {
      return { type: 'formula', text: cleaned };
    }
  }
  if (cleaned.length <= 420 && (TRAP_PREFIX.test(cleaned) || cleaned.includes('ข้อสอบชอบหลอก'))) {
    return { type: 'trap', text: cleaned };
  }
  if (cleaned.length <= 420 && TIP_PREFIX.test(cleaned)) {
    return { type: 'tip', text: cleaned };
  }
  if (cleaned.length <= 500 && EXAMPLE_PREFIX.test(cleaned)) {
    return { type: 'example', label: 'ตัวอย่าง', text: cleaned };
  }
  return { type: 'paragraph', text: cleaned };
}

/**
 * Converts a single chunk's Markdown body into clean, validated `LessonBlock[]`.
 * Also returns the first leading blockquote (if any) so chunk 1 can seed the lesson subtitle.
 */
export function parseMarkdownToBlocks(
  markdown: string,
  options: { stripLeadingH1?: boolean } = {},
): { blocks: LessonBlock[]; leadQuote?: string } {
  const rawLines = markdown.replace(/\r\n/g, '\n').split('\n');
  let startIdx = 0;
  if (options.stripLeadingH1 !== false) {
    while (startIdx < rawLines.length && !rawLines[startIdx]!.trim()) startIdx++;
    if (startIdx < rawLines.length && /^#\s+/.test(rawLines[startIdx]!.trim())) {
      startIdx++;
    }
  }

  const lines = rawLines.slice(startIdx);
  const blocks: LessonBlock[] = [];
  let leadQuote: string | undefined;
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i]!;
    const trimmed = raw.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Markdown pipe table (header + separator + 1+ rows)
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1]!)) {
      const header = splitTableRow(trimmed).map((h) => h || '-');
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i]!.trim();
        if (!rowLine || !rowLine.includes('|')) break;
        if (isTableSeparatorRow(rowLine)) {
          i++;
          continue;
        }
        rows.push(normalizeTableRow(splitTableRow(rowLine), header.length));
        i++;
      }
      if (header.length > 0 && rows.length > 0) {
        blocks.push({ type: 'table', header, rows });
      }
      continue;
    }

    // Blockquote (> ...)
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!.trim())) {
        const qText = lines[i]!.trim().replace(/^>\s?/, '').trim();
        if (qText) quoteLines.push(cleanInlineMarkdown(qText));
        i++;
      }
      const joined = quoteLines.join(' ').trim();
      if (joined) {
        if (!leadQuote) leadQuote = stripPlainMarkdown(joined);
        blocks.push({
          type: TRAP_KEYWORDS.test(joined) ? 'trap' : 'tip',
          text: joined,
        });
      }
      continue;
    }

    // Image / diagram caption (*[ภาพประกอบ/กราฟ] ...* or *ภาพที่ ...*)
    const imgMatch = IMAGE_CAPTION_LINE.exec(trimmed);
    if (imgMatch) {
      const caption = cleanInlineMarkdown(imgMatch[1]!.trim());
      if (caption) {
        blocks.push({ type: 'example', label: 'แผนภาพประกอบ', text: caption });
      }
      i++;
      continue;
    }

    // Visual Diagram label (**[Visual Diagram: ...]**)
    const visualMatch = VISUAL_DIAGRAM_LINE.exec(trimmed);
    if (visualMatch) {
      const label = stripPlainMarkdown(visualMatch[1]!.trim());
      if (label) {
        blocks.push({ type: 'paragraph', text: `**แผนภาพ: ${label}**` });
      }
      i++;
      continue;
    }

    // Subheadings (##, ###, ####)
    const headingMatch = /^#{1,6}\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      const heading = stripPlainMarkdown(headingMatch[1]!.trim());
      if (heading) {
        blocks.push({ type: 'paragraph', text: `**${heading}**` });
      }
      i++;
      continue;
    }

    // Bullet or numbered list
    if (BULLET_LINE.test(raw) || NUMBERED_LINE.test(raw)) {
      const items: string[] = [];
      while (i < lines.length) {
        const cur = lines[i]!;
        const bMatch = BULLET_LINE.exec(cur);
        const nMatch = NUMBERED_LINE.exec(cur);
        if (bMatch) {
          const item = cleanInlineMarkdown(bMatch[1]!);
          if (item) items.push(item);
          i++;
        } else if (nMatch) {
          const item = cleanInlineMarkdown(nMatch[1]!);
          if (item) items.push(item);
          i++;
        } else {
          break;
        }
      }
      if (items.length > 0) {
        blocks.push({ type: 'list', items });
      }
      continue;
    }

    // Paragraph (gather contiguous prose lines that do not start another block type)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i]!;
      const curTrim = cur.trim();
      if (!curTrim) break;
      if (
        /^>\s?/.test(curTrim) ||
        /^#{1,6}\s+/.test(curTrim) ||
        BULLET_LINE.test(cur) ||
        NUMBERED_LINE.test(cur) ||
        IMAGE_CAPTION_LINE.test(curTrim) ||
        VISUAL_DIAGRAM_LINE.test(curTrim) ||
        (curTrim.includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1]!))
      ) {
        break;
      }
      paraLines.push(curTrim);
      i++;
    }

    // If a multi-line paragraph has standalone formula or callout lines mixed with prose, split lines cleanly.
    const isStandaloneLine = (l: string) =>
      (l.includes('=') && /[+\-×/÷%^√]/.test(l) && l.length <= 160) ||
      TRAP_PREFIX.test(l) ||
      TIP_PREFIX.test(l) ||
      EXAMPLE_PREFIX.test(l);
    if (paraLines.length > 1 && paraLines.some(isStandaloneLine)) {
      for (const pl of paraLines) {
        if (pl) blocks.push(classifyCalloutOrParagraph(pl));
      }
    } else if (paraLines.length > 0) {
      const joined = paraLines.join(' ').trim();
      if (joined) blocks.push(classifyCalloutOrParagraph(joined));
    }
  }

  return { blocks, ...(leadQuote ? { leadQuote } : {}) };
}

function cleanSectionTitle(raw: string): string {
  return raw.replace(/\s+/g, ' ').replace(/[:：]\s*$/, '').trim();
}

function pickQuizIdsForLesson(
  info: KruLessonInfo,
  tracks: KruR2TrackShard[],
  rotationIndex: number,
): string[] {
  const exactMajor: KeyedQuestion[] = [];
  const topicMatch: KeyedQuestion[] = [];
  const subjectMatch: KeyedQuestion[] = [];
  const topicSet = new Set(info.topicIds);
  const seen = new Set<string>();

  const pushUnique = (target: KeyedQuestion[], q: KeyedQuestion) => {
    if (seen.has(q.id)) return;
    seen.add(q.id);
    target.push(q);
  };

  for (const track of tracks) {
    if (track.subjectId !== info.subjectId) continue;
    for (const q of track.questions) {
      if (info.majorId && track.majorId === info.majorId) {
        pushUnique(exactMajor, q);
      } else if (topicSet.has(q.topicId)) {
        pushUnique(topicMatch, q);
      } else {
        pushUnique(subjectMatch, q);
      }
    }
  }

  // Restrict major-specific lessons to their own major when enough questions exist,
  // and prefer matching topics for non-major lessons so rotation never leaks other majors.
  const orderedPool =
    info.majorId && exactMajor.length >= LESSON_QUIZ_SIZE
      ? exactMajor
      : !info.majorId && topicMatch.length >= LESSON_QUIZ_SIZE
        ? topicMatch
        : [...exactMajor, ...topicMatch, ...subjectMatch];
  if (orderedPool.length < LESSON_QUIZ_SIZE) {
    throw new Error(
      `Lesson ${info.id} (subject=${info.subjectId}${info.majorId ? `, major=${info.majorId}` : ''}) needs ${LESSON_QUIZ_SIZE} quiz questions, found only ${orderedPool.length}`,
    );
  }

  const picked: string[] = [];
  const start = (rotationIndex * LESSON_QUIZ_SIZE) % orderedPool.length;
  for (let offset = 0; offset < orderedPool.length && picked.length < LESSON_QUIZ_SIZE; offset++) {
    const q = orderedPool[(start + offset) % orderedPool.length]!;
    if (!picked.includes(q.id)) picked.push(q.id);
  }
  return picked;
}

function findPracticeSetId(info: KruLessonInfo, sets: KruSetInfo[]): string | undefined {
  if (info.majorId) {
    const majorSet = sets.find(
      (s) => s.kind === 'subject' && s.partId === info.partId && s.subjectId === info.subjectId && s.majorId === info.majorId,
    );
    if (majorSet) return majorSet.id;
  }
  const generalSet = sets.find(
    (s) => s.kind === 'subject' && s.partId === info.partId && s.subjectId === info.subjectId && !s.majorId,
  );
  if (generalSet) return generalSet.id;
  const anySet = sets.find((s) => s.kind === 'subject' && s.partId === info.partId && s.subjectId === info.subjectId);
  return anySet?.id;
}

export interface BuildDriveLessonsOptions {
  version: string;
  updatedAt: string;
  reservedLessonIds?: Iterable<string>;
}

export interface BuiltDriveLessons {
  lessonInfos: KruLessonInfo[];
  lessonFiles: KruR2LessonFile[];
}

/**
 * Groups `rag_curriculum_chunks.jsonl` rows by `doc_id`, converts every document to a validated
 * `LessonDoc` + `KruLessonInfo`, links `quiz` (5 unique question IDs from matching tracks),
 * `practiceSetId`, and `nextLessonId`, and returns R2-ready lesson payloads.
 */
export function buildDriveLessons(
  chunks: DriveCurriculumChunk[],
  tracks: KruR2TrackShard[],
  sets: KruSetInfo[],
  opts: BuildDriveLessonsOptions,
): BuiltDriveLessons {
  const reserved = new Set<string>(opts.reservedLessonIds ?? KRU_CATALOG.lessons.map((l) => l.id));
  const grouped = new Map<string, DriveCurriculumChunk[]>();
  for (const chunk of chunks) {
    const list = grouped.get(chunk.doc_id);
    if (list) list.push(chunk);
    else grouped.set(chunk.doc_id, [chunk]);
  }

  interface DraftLesson {
    docId: string;
    target: DriveDocTarget;
    info: KruLessonInfo;
    doc: LessonDoc;
  }

  const drafts: DraftLesson[] = [];
  const seenLessonIds = new Set<string>();

  for (const [docId, docChunks] of grouped) {
    const orderedChunks = [...docChunks].sort((a, b) => a.section_index - b.section_index);
    const first = orderedChunks[0]!;
    const target = resolveDriveDocTarget(docId, first.doc_tier, first.major_code);
    if (!target) {
      throw new Error(`Unmapped curriculum doc_id: ${docId} (tier=${first.doc_tier}, major_code=${String(first.major_code)})`);
    }
    if (!KRU_LESSON_SLUG_RE.test(target.id)) {
      throw new Error(`Invalid generated lesson slug for ${docId}: ${target.id}`);
    }
    if (reserved.has(target.id)) {
      throw new Error(`Generated lesson id ${target.id} (from ${docId}) collides with reserved bundled lesson`);
    }
    if (seenLessonIds.has(target.id)) {
      throw new Error(`Duplicate generated lesson id: ${target.id} (from ${docId})`);
    }
    seenLessonIds.add(target.id);

    const sections: LessonSection[] = [];
    let leadSubtitle: string | undefined;

    for (const chunk of orderedChunks) {
      const parsed = parseMarkdownToBlocks(chunk.content_markdown, { stripLeadingH1: true });
      if (!leadSubtitle && parsed.leadQuote) {
        leadSubtitle = parsed.leadQuote;
      }
      if (parsed.blocks.length === 0) continue;
      const title = cleanSectionTitle(chunk.section_title) || `หัวข้อที่ ${sections.length + 1}`;
      sections.push({
        id: `sec-${sections.length + 1}`,
        title,
        blocks: parsed.blocks,
      });
    }

    if (sections.length === 0) {
      throw new Error(`Curriculum doc ${docId} produced zero non-empty sections`);
    }

    if (!leadSubtitle) {
      // Fall back to the first plain paragraph text from section 1.
      const firstPara = sections[0]!.blocks.find((b) => b.type === 'paragraph');
      leadSubtitle = firstPara && firstPara.type === 'paragraph' ? stripPlainMarkdown(firstPara.text) : first.doc_title;
    }

    const subtitle = truncateText(leadSubtitle || first.doc_title, 180);
    const description = truncateText(leadSubtitle || first.doc_title, 140);

    const info: KruLessonInfo = {
      id: target.id,
      partId: target.partId,
      subjectId: target.subjectId,
      ...(target.majorId ? { majorId: target.majorId } : {}),
      tier: target.tier,
      order: target.order,
      title: cleanSectionTitle(first.doc_title),
      description,
      topicIds: [...target.topicIds],
      ready: true,
    };

    const doc: LessonDoc = {
      id: target.id,
      version: 1,
      title: cleanSectionTitle(first.doc_title),
      subtitle,
      kicker: target.kicker,
      sections,
      quiz: [],
    };

    drafts.push({ docId, target, info, doc });
  }

  // Sort deterministically by (partId, order, id)
  drafts.sort((a, b) => a.info.partId.localeCompare(b.info.partId) || a.info.order - b.info.order || a.info.id.localeCompare(b.info.id));

  // Assign quizzes with per-pool rotation so lessons sharing a subject/major get distinct quizzes when possible.
  const poolCursor = new Map<string, number>();
  for (const draft of drafts) {
    const poolKey = draft.info.majorId ? `${draft.info.subjectId}:${draft.info.majorId}` : draft.info.subjectId;
    const rot = poolCursor.get(poolKey) ?? 0;
    poolCursor.set(poolKey, rot + 1);
    draft.doc.quiz = pickQuizIdsForLesson(draft.info, tracks, rot);
    const practiceSetId = findPracticeSetId(draft.info, sets);
    if (practiceSetId) draft.doc.practiceSetId = practiceSetId;
  }

  // Link nextLessonId: major prestudy -> major textbook; otherwise chain by (partId, subjectId) order.
  const majorByIdAndTier = new Map<string, DraftLesson>();
  const nonMajorGroups = new Map<string, DraftLesson[]>();
  for (const draft of drafts) {
    if (draft.info.majorId) {
      majorByIdAndTier.set(`${draft.info.majorId}:${draft.info.tier ?? 'textbook'}`, draft);
    } else {
      const key = `${draft.info.partId}:${draft.info.subjectId}`;
      const list = nonMajorGroups.get(key);
      if (list) list.push(draft);
      else nonMajorGroups.set(key, [draft]);
    }
  }
  for (const draft of drafts) {
    if (draft.info.majorId && draft.info.tier === 'prestudy') {
      const tb = majorByIdAndTier.get(`${draft.info.majorId}:textbook`);
      if (tb) draft.doc.nextLessonId = tb.info.id;
    }
  }
  for (const group of nonMajorGroups.values()) {
    group.sort((a, b) => a.info.order - b.info.order || a.info.id.localeCompare(b.info.id));
    for (let i = 0; i < group.length - 1; i++) {
      group[i]!.doc.nextLessonId = group[i + 1]!.info.id;
    }
  }

  const lessonInfos: KruLessonInfo[] = [];
  const lessonFiles: KruR2LessonFile[] = [];

  for (const draft of drafts) {
    const problems = validateLesson(draft.doc);
    if (problems.length > 0) {
      throw new Error(`Lesson ${draft.info.id} (from ${draft.docId}) failed validateLesson: ${problems.join('; ')}`);
    }
    lessonInfos.push(draft.info);
    lessonFiles.push({
      version: opts.version,
      lessonId: draft.info.id,
      updatedAt: opts.updatedAt,
      doc: draft.doc,
    });
  }

  return { lessonInfos, lessonFiles };
}
