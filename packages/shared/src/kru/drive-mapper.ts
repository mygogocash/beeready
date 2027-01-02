import type { KeyedQuestion } from '../content';
import type { KruFlashcard } from './api';
import {
  KRU_PART_A_FULL_MINUTES,
  KRU_PART_A_FULL_QUESTIONS,
  KRU_PART_A_SITTINGS,
  type KruLessonInfo,
  type KruPartId,
  type KruSetInfo,
  validateKruCatalog,
} from './catalog';
import { KRU_CATALOG } from './catalog-data';
import { type DriveCurriculumChunk, buildDriveLessons } from './drive-lesson-mapper';
import { KRU_MAJORS, type KruMajorId, isKruMajorId, kruMajorByCode } from './majors';
import {
  KRU_LESSON_SLUG_RE,
  type KruR2FlashcardsFile,
  type KruR2LessonFile,
  type KruR2Manifest,
  type KruR2TrackShard,
  type KruR2TrackSummary,
  isKruR2LessonFile,
  isKruR2Manifest,
  isKruR2TrackShard,
  kruTrackKey,
} from './r2-schema';

/**
 * Pure mapper and validator for the ครูผู้ช่วย Google Drive Golden Seed question bank:
 * - 13-field JSONL question records (`CAT01`–`CAT06`, 24 subtypes) from `golden_2400.jsonl`
 * - 13-field JSONL major records (`MAJOR_01`–`MAJOR_14`) from `engine_600m.py`
 * - Active-recall flashcards from `flashcards.jsonl`
 *
 * Produces validated R2 payloads matching `r2-schema.ts` without touching the filesystem.
 */

export const DRIVE_CHOICE_KEYS = ['ก', 'ข', 'ค', 'ง'] as const;
export type DriveChoiceKey = (typeof DRIVE_CHOICE_KEYS)[number];

export const DRIVE_CHOICE_INDEX: Readonly<Record<DriveChoiceKey, number>> = {
  ก: 0,
  ข: 1,
  ค: 2,
  ง: 3,
};

export interface DriveQuestionRecord {
  id: string;
  exam_part: string;
  category_id: string;
  category_name: string;
  sub_type: string;
  difficulty: number;
  question: string;
  choices: Record<DriveChoiceKey, string>;
  answer: DriveChoiceKey;
  answer_text: string;
  explanation: string;
  ref_rule: string;
  trap_note: string;
}

export interface DriveFlashcardRecord {
  card_id: string;
  doc_id?: string;
  doc_tier?: string;
  exam_part?: string;
  category_id?: string;
  major_code?: string | null;
  card_type?: string;
  section_title?: string;
  front: string;
  back: string;
  ref_rule?: string;
  trap_note?: string;
  difficulty?: number;
  srs_intervals_days?: number[];
  source_drive_url?: string;
}

export interface DriveTopicMapping {
  partId: KruPartId;
  subjectId: string;
  topicId: string;
  trackId: string;
  majorId?: KruMajorId;
}

export interface DriveMappingError {
  source: 'golden' | 'engine' | 'flashcard';
  line?: number;
  id?: string;
  field?: string;
  message: string;
}

export interface MappedDriveQuestion {
  question: KeyedQuestion;
  partId: KruPartId;
  subjectId: string;
  trackId: string;
  majorId?: KruMajorId;
}

export interface DriveImportBundle {
  manifest: KruR2Manifest;
  tracks: KruR2TrackShard[];
  flashcards: KruR2FlashcardsFile;
  lessons?: KruR2LessonFile[];
}

export interface DriveImportOptions {
  version?: string;
  updatedAt?: string;
  source?: string;
  /** Target questions per subject/major/SJT practice set (default: 25). */
  setSize?: number;
  /** Maximum number of Part A full mock sets to emit (default: 4). */
  partAFullMockCount?: number;
  /** Target question count per Part A full mock set (default: 100). */
  partAFullMockSize?: number;
  /** Maximum number of Part B full mock sets to emit (default: 2). */
  partBFullMockCount?: number;
  /** Target question count per Part B full mock set (default: 100). */
  partBFullMockSize?: number;
  /** Set IDs that live sets must never collide with (default: bundled KRU_CATALOG.sets). */
  reservedSetIds?: Iterable<string>;
  /** Lesson IDs that live lessons must never collide with (default: bundled KRU_CATALOG.lessons). */
  reservedLessonIds?: Iterable<string>;
  /** Optional Drive `rag_curriculum_chunks.jsonl` records to convert into R2 structured lessons. */
  curriculumChunks?: DriveCurriculumChunk[];
}

/**
 * All 24 official `(category_id, sub_type)` pairs from `golden_2400.jsonl` (`CAT01`–`CAT06`).
 * Key format: `${category_id}::${sub_type}`.
 */
export const DRIVE_CATEGORY_SUBTYPE_MAP: Readonly<Record<string, DriveTopicMapping>> = {
  // Part A — CAT01: ความสามารถในการคิดวิเคราะห์ (7 subtypes)
  'CAT01::number_series': {
    partId: 'a',
    subjectId: 'a-analysis',
    topicId: 'a-analysis-series',
    trackId: 'a-analysis',
  },
  'CAT01::general_math': {
    partId: 'a',
    subjectId: 'a-analysis',
    topicId: 'a-analysis-math',
    trackId: 'a-analysis',
  },
  'CAT01::formal_logic': {
    partId: 'a',
    subjectId: 'a-analysis',
    topicId: 'a-analysis-conditions',
    trackId: 'a-analysis',
  },
  'CAT01::thai_language_comprehension': {
    partId: 'a',
    subjectId: 'a-analysis',
    topicId: 'a-analysis-summary',
    trackId: 'a-analysis',
  },
  'CAT01::symbolic_inequalities': {
    partId: 'a',
    subjectId: 'a-analysis',
    topicId: 'a-analysis-inequalities',
    trackId: 'a-analysis',
  },
  'CAT01::data_tables': {
    partId: 'a',
    subjectId: 'a-analysis',
    topicId: 'a-analysis-tables',
    trackId: 'a-analysis',
  },
  'CAT01::verbal_analogies': {
    partId: 'a',
    subjectId: 'a-analysis',
    topicId: 'a-analysis-logic',
    trackId: 'a-analysis',
  },

  // Part A — CAT02: ภาษาอังกฤษ (4 subtypes)
  'CAT02::english_grammar': {
    partId: 'a',
    subjectId: 'a-english',
    topicId: 'a-english-grammar',
    trackId: 'a-english',
  },
  'CAT02::english_reading': {
    partId: 'a',
    subjectId: 'a-english',
    topicId: 'a-english-reading',
    trackId: 'a-english',
  },
  'CAT02::english_vocabulary': {
    partId: 'a',
    subjectId: 'a-english',
    topicId: 'a-english-vocab',
    trackId: 'a-english',
  },
  'CAT02::english_conversation': {
    partId: 'a',
    subjectId: 'a-english',
    topicId: 'a-english-conversation',
    trackId: 'a-english',
  },

  // Part A — CAT03: ความรู้และลักษณะการเป็นข้าราชการที่ดี (4 subtypes)
  'CAT03::state_administration_act': {
    partId: 'a',
    subjectId: 'a-teacher',
    topicId: 'a-teacher-admin',
    trackId: 'a-teacher',
  },
  'CAT03::good_governance_decree': {
    partId: 'a',
    subjectId: 'a-teacher',
    topicId: 'a-teacher-governance',
    trackId: 'a-teacher',
  },
  'CAT03::admin_procedure_and_tort_acts': {
    partId: 'a',
    subjectId: 'a-teacher',
    topicId: 'a-teacher-procedure',
    trackId: 'a-teacher',
  },
  'CAT03::ethics_and_criminal_misconduct': {
    partId: 'a',
    subjectId: 'a-teacher',
    topicId: 'a-teacher-conduct',
    trackId: 'a-teacher',
  },

  // Part B — CAT04: มาตรฐานความรู้วิชาชีพครูและกฎหมายการศึกษา (4 subtypes)
  'CAT04::curriculum_and_active_learning': {
    partId: 'b',
    subjectId: 'b-teaching',
    topicId: 'b-teaching-curriculum',
    trackId: 'b-teaching',
  },
  'CAT04::educational_psychology_and_guidance': {
    partId: 'b',
    subjectId: 'b-teaching',
    topicId: 'b-teaching-psychology',
    trackId: 'b-teaching',
  },
  'CAT04::assessment_research_and_qa': {
    partId: 'b',
    subjectId: 'b-teaching',
    topicId: 'b-teaching-assessment',
    trackId: 'b-teaching',
  },
  'CAT04::education_laws_and_moe_policy': {
    partId: 'b',
    subjectId: 'b-law',
    topicId: 'b-law-education',
    trackId: 'b-law',
  },

  // Part B — CAT05: มาตรฐานความรู้ทั่วไปในวิชาเอกและ PCK (3 subtypes)
  'CAT05::major_stem_math_science_cs': {
    partId: 'b',
    subjectId: 'b-major',
    topicId: 'b-major-stem',
    trackId: 'b-major',
  },
  'CAT05::major_humanities_thai_english_social': {
    partId: 'b',
    subjectId: 'b-major',
    topicId: 'b-major-humanities',
    trackId: 'b-major',
  },
  'CAT05::major_early_childhood_primary_pck': {
    partId: 'b',
    subjectId: 'b-major',
    topicId: 'b-major-early',
    trackId: 'b-major',
  },

  // Part C — CAT06: ความเหมาะสมกับตำแหน่งและวิชาชีพครู (2 subtypes)
  'CAT06::teacher_ethics_and_situational_judgment': {
    partId: 'c',
    subjectId: 'c-sjt',
    topicId: 'c-sjt-ethics',
    trackId: 'c-sjt',
  },
  'CAT06::teaching_demo_portfolio_and_civic_identity': {
    partId: 'c',
    subjectId: 'c-sjt',
    topicId: 'c-sjt-demo',
    trackId: 'c-sjt',
  },
};

const CORE_TRACK_ORDER = [
  'a-analysis',
  'a-english',
  'a-teacher',
  'b-teaching',
  'b-law',
  'b-major',
  ...KRU_MAJORS.map((m) => `b-${m.id}`),
  'c-sjt',
] as const;

const TRACK_TITLES: Readonly<Record<string, string>> = {
  'a-analysis': 'ความสามารถในการคิดวิเคราะห์',
  'a-english': 'ภาษาอังกฤษ',
  'a-teacher': 'ความรู้และลักษณะการเป็นข้าราชการที่ดี',
  'b-teaching': 'การจัดการเรียนการสอน',
  'b-law': 'กฎหมายและระเบียบที่เกี่ยวข้อง',
  'b-major': 'วิชาเอก (ความรู้ทั่วไปและ PCK)',
  'c-sjt': 'สถานการณ์จำลองและสมรรถนะวิชาชีพ',
  ...Object.fromEntries(KRU_MAJORS.map((m) => [`b-${m.id}`, `วิชาเอก${m.shortTitle}`])),
};

const SET_TITLE_PREFIX: Readonly<Record<string, string>> = {
  'a-analysis': 'ฝึก Analysis',
  'a-english': 'ฝึก English',
  'a-teacher': 'ฝึก Good teacher',
  'b-teaching': 'ฝึกการจัดการเรียนการสอน',
  'b-law': 'ฝึกกฎหมายการศึกษา',
  'b-major': 'ฝึกวิชาเอกพื้นฐาน',
  'c-sjt': 'ฝึก SJT ภาค ค.',
  ...Object.fromEntries(KRU_MAJORS.map((m) => [`b-${m.id}`, `ฝึกวิชาเอก${m.shortTitle}`])),
};

const FLASHCARD_CATEGORY_SUBJECT: Readonly<Record<string, string>> = {
  CAT01: 'a-analysis',
  CAT02: 'a-english',
  CAT03: 'a-teacher',
  CAT04: 'b-teaching',
  CAT05: 'b-major',
  CAT06: 'c-sjt',
  CAT01_CAT02_CAT03: 'a-analysis',
  CAT02_CAT03: 'a-english',
  CAT04_CAT06: 'b-teaching',
  ALL: 'a-analysis',
};

const VALID_TOPICS = new Map<string, string>();
for (const part of KRU_CATALOG.parts) {
  for (const subject of part.subjects) {
    for (const topic of subject.topics) {
      VALID_TOPICS.set(topic.id, subject.id);
    }
  }
}

export function resolveDriveMajor(code: string): DriveTopicMapping | undefined {
  const major = kruMajorByCode(code);
  if (!major) return undefined;
  return {
    partId: 'b',
    subjectId: 'b-major',
    topicId: `b-${major.id}`,
    trackId: `b-${major.id}`,
    majorId: major.id,
  };
}

export function resolveDriveMapping(categoryId: string, subType: string): DriveTopicMapping | undefined {
  const key = `${categoryId}::${subType}`;
  const exact = Object.hasOwn(DRIVE_CATEGORY_SUBTYPE_MAP, key) ? DRIVE_CATEGORY_SUBTYPE_MAP[key] : undefined;
  if (exact) return exact;
  return resolveDriveMajor(categoryId);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isDifficulty(value: unknown): value is 1 | 2 | 3 | 4 | 5 {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5;
}

function isDriveChoiceKey(value: unknown): value is DriveChoiceKey {
  return typeof value === 'string' && (DRIVE_CHOICE_KEYS as readonly string[]).includes(value);
}

export type DriveValidationResult<T> = { ok: true; value: T } | { ok: false; errors: DriveMappingError[] };

/**
 * Validates a 13-field Drive question record (golden or engine) and maps it to BeeReady's
 * `KeyedQuestion` contract. Never silently coerces invalid values or drops malformed rows.
 */
export function validateDriveQuestion(
  raw: unknown,
  meta: { source?: 'golden' | 'engine'; line?: number } = {},
): DriveValidationResult<MappedDriveQuestion> {
  const source = meta.source ?? 'golden';
  const line = meta.line;
  const errors: DriveMappingError[] = [];

  if (!isRecord(raw)) {
    return {
      ok: false,
      errors: [{ source, line, message: 'record must be a JSON object' }],
    };
  }

  const id = typeof raw.id === 'string' ? raw.id.trim() : undefined;
  const push = (field: string, message: string) => {
    errors.push({ source, line, id: id || undefined, field, message });
  };

  for (const field of ['id', 'exam_part', 'category_id', 'category_name', 'sub_type', 'question', 'answer_text', 'explanation'] as const) {
    if (!isNonEmptyString(raw[field])) {
      push(field, `${field} must be a non-empty string`);
    }
  }

  if (typeof raw.ref_rule !== 'string') {
    push('ref_rule', 'ref_rule must be a string');
  }
  if (typeof raw.trap_note !== 'string') {
    push('trap_note', 'trap_note must be a string');
  }

  if (!isDifficulty(raw.difficulty)) {
    push('difficulty', `difficulty must be an integer between 1 and 5 (got ${String(raw.difficulty)})`);
  }

  let choicesArray: string[] | undefined;
  let answerIndex: number | undefined;

  if (!isRecord(raw.choices)) {
    push('choices', 'choices must be an object with keys ก, ข, ค, ง');
  } else {
    const out: string[] = [];
    for (const key of DRIVE_CHOICE_KEYS) {
      const value = raw.choices[key];
      if (!isNonEmptyString(value)) {
        push(`choices.${key}`, `choice ${key} must be a non-empty string`);
      } else {
        out.push(value.trim());
      }
    }
    if (out.length === DRIVE_CHOICE_KEYS.length) {
      choicesArray = out;
    }
  }

  if (!isDriveChoiceKey(raw.answer)) {
    push('answer', `answer must be one of ก, ข, ค, ง (got ${String(raw.answer)})`);
  } else {
    answerIndex = DRIVE_CHOICE_INDEX[raw.answer];
    if (choicesArray && isNonEmptyString(raw.answer_text)) {
      const selected = choicesArray[answerIndex];
      if (selected !== raw.answer_text.trim()) {
        push('answer_text', `answer_text does not match choices.${raw.answer}`);
      }
    }
  }

  let mapping: DriveTopicMapping | undefined;
  if (isNonEmptyString(raw.category_id) && isNonEmptyString(raw.sub_type)) {
    mapping = resolveDriveMapping(raw.category_id.trim(), raw.sub_type.trim());
    if (!mapping) {
      push('sub_type', `unmapped (category_id, sub_type): (${raw.category_id}, ${raw.sub_type})`);
    } else if (VALID_TOPICS.get(mapping.topicId) !== mapping.subjectId) {
      push('topicId', `mapped topic ${mapping.topicId} is not registered under subject ${mapping.subjectId}`);
    }
  }

  if (errors.length > 0 || !mapping || !choicesArray || answerIndex === undefined || !isDifficulty(raw.difficulty)) {
    return { ok: false, errors };
  }

  const refRule = (raw.ref_rule as string).trim();
  const trapNote = (raw.trap_note as string).trim();

  const question: KeyedQuestion = {
    id: (raw.id as string).trim(),
    subjectId: mapping.subjectId,
    topicId: mapping.topicId,
    prompt: (raw.question as string).trim(),
    choices: choicesArray,
    answerIndex,
    explanation: (raw.explanation as string).trim(),
    difficulty: raw.difficulty,
    ...(refRule ? { refRule } : {}),
    ...(trapNote ? { trapNote } : {}),
  };

  return {
    ok: true,
    value: {
      question,
      partId: mapping.partId,
      subjectId: mapping.subjectId,
      trackId: mapping.trackId,
      ...(mapping.majorId ? { majorId: mapping.majorId } : {}),
    },
  };
}

/**
 * Validates and maps a flashcard JSONL row from Drive `flashcards.jsonl` to `KruFlashcard`.
 */
export function mapDriveFlashcard(
  raw: unknown,
  meta: { line?: number } = {},
): DriveValidationResult<KruFlashcard> {
  const line = meta.line;
  const errors: DriveMappingError[] = [];

  if (!isRecord(raw)) {
    return {
      ok: false,
      errors: [{ source: 'flashcard', line, message: 'record must be a JSON object' }],
    };
  }

  const id = typeof raw.card_id === 'string' ? raw.card_id.trim() : undefined;
  const push = (field: string, message: string) => {
    errors.push({ source: 'flashcard', line, id: id || undefined, field, message });
  };

  if (!isNonEmptyString(raw.card_id)) push('card_id', 'card_id must be a non-empty string');
  if (!isNonEmptyString(raw.front)) push('front', 'front must be a non-empty string');
  if (!isNonEmptyString(raw.back)) push('back', 'back must be a non-empty string');

  const categoryId = isNonEmptyString(raw.category_id) ? raw.category_id.trim() : 'ALL';
  let subjectId = Object.hasOwn(FLASHCARD_CATEGORY_SUBJECT, categoryId) ? FLASHCARD_CATEGORY_SUBJECT[categoryId] : undefined;
  let topicId: string | undefined;
  let majorId: KruMajorId | undefined;
  const tags: string[] = [];

  const addTag = (tag: string | undefined) => {
    if (!tag) return;
    const t = tag.trim();
    if (t && !tags.includes(t)) tags.push(t);
  };

  if (raw.major_code !== undefined && raw.major_code !== null) {
    if (typeof raw.major_code !== 'string') {
      push('major_code', 'major_code must be a string or null');
    } else if (raw.major_code.trim().length > 0) {
      const codes = raw.major_code
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const resolved = codes.map((c) => {
        const major = kruMajorByCode(c);
        if (!major) push('major_code', `unknown major_code: ${c}`);
        return major;
      });
      if (resolved.length === 1 && resolved[0]) {
        majorId = resolved[0].id;
        subjectId = 'b-major';
        topicId = `b-${resolved[0].id}`;
      } else if (resolved.length > 1) {
        subjectId = 'b-major';
        for (const m of resolved) {
          if (m) addTag(m.id);
        }
      }
    }
  }

  if (!subjectId) {
    const majorFromCat = kruMajorByCode(categoryId);
    if (majorFromCat) {
      majorId = majorFromCat.id;
      subjectId = 'b-major';
      topicId = `b-${majorFromCat.id}`;
    } else {
      push('category_id', `unmapped flashcard category_id: ${categoryId}`);
    }
  }

  if (raw.difficulty !== undefined && !isDifficulty(raw.difficulty)) {
    push('difficulty', `difficulty must be an integer between 1 and 5 (got ${String(raw.difficulty)})`);
  }

  if (errors.length > 0 || !subjectId) {
    return { ok: false, errors };
  }

  addTag(typeof raw.card_type === 'string' ? raw.card_type : undefined);
  addTag(typeof raw.doc_tier === 'string' ? raw.doc_tier : undefined);
  if (categoryId) addTag(categoryId);

  const refRule = typeof raw.ref_rule === 'string' ? raw.ref_rule.trim() : '';
  const trapNote = typeof raw.trap_note === 'string' ? raw.trap_note.trim() : '';

  const card: KruFlashcard = {
    id: (raw.card_id as string).trim(),
    subjectId,
    ...(topicId ? { topicId } : {}),
    ...(majorId ? { majorId } : {}),
    front: (raw.front as string).trim(),
    back: (raw.back as string).trim(),
    ...(refRule ? { refRule } : {}),
    ...(trapNote ? { trapNote } : {}),
    ...(isDifficulty(raw.difficulty) ? { difficulty: raw.difficulty } : {}),
    ...(tags.length > 0 ? { tags } : {}),
  };

  return { ok: true, value: card };
}

/**
 * Interleaves items round-robin across `topicId` buckets so every sliced set gets balanced coverage.
 */
function interleaveByTopic(questions: KeyedQuestion[]): KeyedQuestion[] {
  const buckets = new Map<string, KeyedQuestion[]>();
  for (const q of questions) {
    const list = buckets.get(q.topicId);
    if (list) list.push(q);
    else buckets.set(q.topicId, [q]);
  }
  const queues = [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, items]) => items);
  const out: KeyedQuestion[] = [];
  let idx = 0;
  while (true) {
    let added = false;
    for (const queue of queues) {
      if (idx < queue.length) {
        out.push(queue[idx]!);
        added = true;
      }
    }
    if (!added) break;
    idx++;
  }
  return out;
}

function nextFreeNumber(prefix: string, start: number, reserved: Set<string>): number {
  let n = start;
  while (reserved.has(`${prefix}-${n}`)) n++;
  return n;
}

function buildTrackSets(
  track: KruR2TrackShard,
  setSize: number,
  reserved: Set<string>,
): KruSetInfo[] {
  const sets: KruSetInfo[] = [];
  const prefix = track.trackId === 'b-major' ? 'b-major-general' : track.trackId;
  const titlePrefix = Object.hasOwn(SET_TITLE_PREFIX, track.trackId) ? SET_TITLE_PREFIX[track.trackId]! : track.trackId;
  const total = track.questions.length;
  if (total === 0) return sets;

  let nextNum = nextFreeNumber(prefix, 1, reserved);
  for (let offset = 0; offset < total; offset += setSize) {
    const slice = track.questions.slice(offset, offset + setSize);
    if (slice.length === 0) break;
    while (reserved.has(`${prefix}-${nextNum}`)) nextNum++;
    const id = `${prefix}-${nextNum}`;
    reserved.add(id);
    const topicIds = [...new Set(slice.map((q) => q.topicId))].sort();
    sets.push({
      id,
      partId: track.partId,
      kind: 'subject',
      subjectId: track.subjectId,
      ...(track.majorId ? { majorId: track.majorId } : {}),
      number: nextNum,
      title: `${titlePrefix} ชุดที่ ${nextNum}`,
      questionCount: slice.length,
      topicIds,
    });
    nextNum++;
  }
  return sets;
}

/**
 * Builds the full validated R2 bundle (`manifest`, `tracks[]`, `flashcards`) from mapped records.
 * Guarantees unique question IDs, unique flashcard IDs, and zero collisions with reserved set IDs.
 */
export function buildDriveImportBundle(
  mappedQuestions: MappedDriveQuestion[],
  flashcards: KruFlashcard[],
  options: DriveImportOptions = {},
): DriveImportBundle {
  const version = options.version ?? 'drive-v1';
  const updatedAt = options.updatedAt ?? new Date().toISOString();
  const source = options.source ?? 'drive-golden-seed';
  const setSize = options.setSize ?? 25;
  const partAFullMockCount = options.partAFullMockCount ?? 4;
  const partAFullMockSize = options.partAFullMockSize ?? KRU_PART_A_FULL_QUESTIONS;
  const partBFullMockCount = options.partBFullMockCount ?? 2;
  const partBFullMockSize = options.partBFullMockSize ?? 100;
  const reserved = new Set<string>(options.reservedSetIds ?? KRU_CATALOG.sets.map((s) => s.id));

  // Enforce unique question IDs globally
  const seenQuestionIds = new Set<string>();
  const dupQuestionIds: string[] = [];
  const byTrack = new Map<string, { partId: KruPartId; subjectId: string; majorId?: KruMajorId; questions: KeyedQuestion[] }>();

  for (const item of mappedQuestions) {
    if (seenQuestionIds.has(item.question.id)) {
      dupQuestionIds.push(item.question.id);
      continue;
    }
    seenQuestionIds.add(item.question.id);

    const existing = byTrack.get(item.trackId);
    if (existing) {
      existing.questions.push(item.question);
    } else {
      byTrack.set(item.trackId, {
        partId: item.partId,
        subjectId: item.subjectId,
        ...(item.majorId ? { majorId: item.majorId } : {}),
        questions: [item.question],
      });
    }
  }
  if (dupQuestionIds.length > 0) {
    throw new Error(`Duplicate question IDs detected (${dupQuestionIds.length}): ${dupQuestionIds.slice(0, 10).join(', ')}`);
  }

  // Enforce unique flashcard IDs globally
  const seenCardIds = new Set<string>();
  const dupCardIds: string[] = [];
  for (const card of flashcards) {
    if (seenCardIds.has(card.id)) dupCardIds.push(card.id);
    else seenCardIds.add(card.id);
  }
  if (dupCardIds.length > 0) {
    throw new Error(`Duplicate flashcard IDs detected (${dupCardIds.length}): ${dupCardIds.slice(0, 10).join(', ')}`);
  }

  // Order tracks canonically
  const trackOrderIndex = new Map<string, number>(CORE_TRACK_ORDER.map((id, i) => [id, i]));
  const orderedTrackIds = [...byTrack.keys()].sort((a, b) => {
    const ia = trackOrderIndex.get(a) ?? 999;
    const ib = trackOrderIndex.get(b) ?? 999;
    return ia - ib || a.localeCompare(b);
  });

  const tracks: KruR2TrackShard[] = [];
  const trackSummaries: KruR2TrackSummary[] = [];
  const countByTrack = new Map<string, number>();

  for (const trackId of orderedTrackIds) {
    const entry = byTrack.get(trackId)!;
    const balanced = interleaveByTopic(entry.questions);
    const topicIds = [...new Set(balanced.map((q) => q.topicId))].sort();
    const shard: KruR2TrackShard = {
      version,
      trackId,
      partId: entry.partId,
      subjectId: entry.subjectId,
      ...(entry.majorId ? { majorId: entry.majorId } : {}),
      questions: balanced,
    };
    tracks.push(shard);
    trackSummaries.push({
      id: trackId,
      key: kruTrackKey(trackId),
      partId: entry.partId,
      subjectId: entry.subjectId,
      ...(entry.majorId ? { majorId: entry.majorId } : {}),
      title: Object.hasOwn(TRACK_TITLES, trackId) ? TRACK_TITLES[trackId]! : trackId,
      questionCount: balanced.length,
      topicIds,
    });
    countByTrack.set(trackId, balanced.length);
  }

  const sets: KruSetInfo[] = [];

  // Part A full mocks (only if all 3 Part A tracks have questions)
  const aCounts = [
    countByTrack.get('a-analysis') ?? 0,
    countByTrack.get('a-english') ?? 0,
    countByTrack.get('a-teacher') ?? 0,
  ];
  const aTotal = aCounts[0]! + aCounts[1]! + aCounts[2]!;
  if (aCounts.every((c) => c > 0) && partAFullMockCount > 0) {
    const mockSize = Math.min(partAFullMockSize, aTotal);
    let nextNum = nextFreeNumber('a-full', 1, reserved);
    for (let i = 0; i < partAFullMockCount; i++) {
      while (reserved.has(`a-full-${nextNum}`)) nextNum++;
      const id = `a-full-${nextNum}`;
      reserved.add(id);
      sets.push({
        id,
        partId: 'a',
        kind: 'full',
        number: nextNum,
        title: `สอบชุดเต็ม ภาค ก. ชุดที่ ${nextNum}`,
        questionCount: mockSize,
        topicIds: [],
        minutes: KRU_PART_A_FULL_MINUTES,
        minutesConfirmed: false, // ว14/2566 gives marks only; times come from the exam runner
        sittings: KRU_PART_A_SITTINGS.map((x) => ({ ...x })),
      });
      nextNum++;
    }
  }

  // Part A subject sets
  for (const track of tracks) {
    if (track.partId === 'a') {
      sets.push(...buildTrackSets(track, setSize, reserved));
    }
  }

  // Part B full mocks (only if teaching + law + general major tracks all exist)
  const bCounts = [
    countByTrack.get('b-teaching') ?? 0,
    countByTrack.get('b-law') ?? 0,
    countByTrack.get('b-major') ?? 0,
  ];
  const bTotal = bCounts[0]! + bCounts[1]! + bCounts[2]!;
  if (bCounts.every((c) => c > 0) && partBFullMockCount > 0) {
    const mockSize = Math.min(partBFullMockSize, bTotal);
    let nextNum = nextFreeNumber('b-full', 1, reserved);
    for (let i = 0; i < partBFullMockCount; i++) {
      while (reserved.has(`b-full-${nextNum}`)) nextNum++;
      const id = `b-full-${nextNum}`;
      reserved.add(id);
      sets.push({
        id,
        partId: 'b',
        kind: 'full',
        number: nextNum,
        title: `สอบชุดเต็ม ภาค ข. ชุดที่ ${nextNum}`,
        questionCount: mockSize,
        topicIds: [],
        minutes: 180,
        minutesConfirmed: false,
      });
      nextNum++;
    }
  }

  // Part B & Part C subject / major / SJT sets
  for (const track of tracks) {
    if (track.partId === 'b' || track.partId === 'c') {
      sets.push(...buildTrackSets(track, setSize, reserved));
    }
  }

  const totalQuestions = tracks.reduce((sum, t) => sum + t.questions.length, 0);

  const builtLessons = options.curriculumChunks?.length
    ? buildDriveLessons(options.curriculumChunks, tracks, sets, {
        version,
        updatedAt,
        reservedLessonIds: options.reservedLessonIds ?? KRU_CATALOG.lessons.map((l) => l.id),
      })
    : undefined;

  const manifest: KruR2Manifest = {
    version,
    updatedAt,
    source,
    totalQuestions,
    flashcardCount: flashcards.length,
    ...(builtLessons ? { lessonCount: builtLessons.lessonInfos.length } : {}),
    tracks: trackSummaries,
    sets,
    ...(builtLessons ? { lessons: builtLessons.lessonInfos } : {}),
  };

  const flashcardsFile: KruR2FlashcardsFile = {
    version,
    updatedAt,
    source,
    cards: flashcards,
  };

  const bundle: DriveImportBundle = {
    manifest,
    tracks,
    flashcards: flashcardsFile,
    ...(builtLessons ? { lessons: builtLessons.lessonFiles } : {}),
  };

  const errors = verifyDriveImportBundle(bundle, {
    reservedSetIds: options.reservedSetIds ?? KRU_CATALOG.sets.map((s) => s.id),
    reservedLessonIds: options.reservedLessonIds ?? KRU_CATALOG.lessons.map((l) => l.id),
  });
  if (errors.length > 0) {
    throw new Error(`Generated R2 bundle failed verification:\n- ${errors.slice(0, 20).join('\n- ')}`);
  }

  return bundle;
}

/**
 * Verifies an entire generated R2 bundle (manifest, shards, flashcards, uniqueness, catalog merge).
 * Returns an array of error descriptions (empty when completely valid).
 */
export function verifyDriveImportBundle(
  bundle: DriveImportBundle,
  options: { reservedSetIds?: Iterable<string>; reservedLessonIds?: Iterable<string> } = {},
): string[] {
  const errors: string[] = [];
  const reserved = new Set<string>(options.reservedSetIds ?? KRU_CATALOG.sets.map((s) => s.id));
  const reservedLessons = new Set<string>(options.reservedLessonIds ?? KRU_CATALOG.lessons.map((l) => l.id));

  if (!isKruR2Manifest(bundle.manifest)) {
    errors.push('manifest failed isKruR2Manifest validation');
    return errors;
  }

  const shardById = new Map<string, KruR2TrackShard>();
  const seenQuestionIds = new Set<string>();
  let totalQuestions = 0;

  for (const shard of bundle.tracks) {
    if (!isKruR2TrackShard(shard)) {
      errors.push(`track shard ${String((shard as { trackId?: unknown })?.trackId)} failed isKruR2TrackShard validation`);
      continue;
    }
    if (shardById.has(shard.trackId)) {
      errors.push(`duplicate track shard id: ${shard.trackId}`);
      continue;
    }
    shardById.set(shard.trackId, shard);

    if (shard.majorId !== undefined && !isKruMajorId(shard.majorId)) {
      errors.push(`track shard ${shard.trackId} has invalid majorId: ${String(shard.majorId)}`);
    }

    for (const q of shard.questions) {
      totalQuestions++;
      if (seenQuestionIds.has(q.id)) {
        errors.push(`duplicate question id across shards: ${q.id}`);
      } else {
        seenQuestionIds.add(q.id);
      }
      if (q.subjectId !== shard.subjectId) {
        errors.push(`question ${q.id} subjectId ${q.subjectId} does not match shard ${shard.trackId} subjectId ${shard.subjectId}`);
      }
      if (VALID_TOPICS.get(q.topicId) !== q.subjectId) {
        errors.push(`question ${q.id} topicId ${q.topicId} is not valid for subject ${q.subjectId}`);
      }
      if (q.choices.length < 2 || q.choices.some((c) => c.trim().length === 0)) {
        errors.push(`question ${q.id} has empty choice(s)`);
      }
      if (q.answerIndex < 0 || q.answerIndex >= q.choices.length) {
        errors.push(`question ${q.id} has out-of-range answerIndex ${q.answerIndex}`);
      }
    }
  }

  if (bundle.manifest.tracks.length !== shardById.size) {
    errors.push(`manifest tracks count (${bundle.manifest.tracks.length}) != shard files (${shardById.size})`);
  }

  for (const summary of bundle.manifest.tracks) {
    const shard = shardById.get(summary.id);
    if (!shard) {
      errors.push(`manifest references missing track shard: ${summary.id}`);
      continue;
    }
    if (summary.key !== kruTrackKey(summary.id)) {
      errors.push(`manifest track ${summary.id} has unexpected key ${summary.key}`);
    }
    if (summary.questionCount !== shard.questions.length) {
      errors.push(`manifest track ${summary.id} questionCount ${summary.questionCount} != shard length ${shard.questions.length}`);
    }
  }

  if (bundle.manifest.totalQuestions !== totalQuestions) {
    errors.push(`manifest totalQuestions (${bundle.manifest.totalQuestions}) != sum of shards (${totalQuestions})`);
  }

  const seenSetIds = new Set<string>();
  for (const set of bundle.manifest.sets) {
    if (reserved.has(set.id)) {
      errors.push(`set id collides with reserved bundled set: ${set.id}`);
    }
    if (seenSetIds.has(set.id)) {
      errors.push(`duplicate set id in manifest: ${set.id}`);
    }
    seenSetIds.add(set.id);
    if (set.majorId !== undefined && !isKruMajorId(set.majorId)) {
      errors.push(`set ${set.id} has invalid majorId: ${String(set.majorId)}`);
    }
  }

  // Ensure live sets (and lessons, if present) merge cleanly into bundled KRU_CATALOG
  const manifestLessons: KruLessonInfo[] = bundle.manifest.lessons ?? [];
  const mergedErrors = validateKruCatalog({
    ...KRU_CATALOG,
    lessons: [...KRU_CATALOG.lessons, ...manifestLessons],
    sets: [...KRU_CATALOG.sets, ...bundle.manifest.sets],
  });
  for (const err of mergedErrors) {
    errors.push(`merged catalog validation: ${err}`);
  }

  // Lessons validation (optional for backward compatibility with Wave 2 bundles)
  const lessonFiles = bundle.lessons ?? [];
  if (bundle.manifest.lessons !== undefined || bundle.lessons !== undefined) {
    const questionById = new Map<string, KeyedQuestion>();
    for (const shard of shardById.values()) {
      for (const q of shard.questions) questionById.set(q.id, q);
    }
    const mergedSetIds = new Set<string>([...KRU_CATALOG.sets.map((s) => s.id), ...bundle.manifest.sets.map((s) => s.id)]);
    const mergedLessonIds = new Set<string>([...KRU_CATALOG.lessons.map((l) => l.id), ...manifestLessons.map((l) => l.id)]);

    if (bundle.manifest.lessonCount !== undefined && bundle.manifest.lessonCount !== manifestLessons.length) {
      errors.push(`manifest lessonCount (${bundle.manifest.lessonCount}) != manifest.lessons.length (${manifestLessons.length})`);
    }
    if (manifestLessons.length !== lessonFiles.length) {
      errors.push(`manifest lessons count (${manifestLessons.length}) != lesson files (${lessonFiles.length})`);
    }

    const lessonFileById = new Map<string, KruR2LessonFile>();
    for (const file of lessonFiles) {
      if (!isKruR2LessonFile(file)) {
        errors.push(`lesson file ${String((file as { lessonId?: unknown })?.lessonId)} failed isKruR2LessonFile validation`);
        continue;
      }
      if (lessonFileById.has(file.lessonId)) {
        errors.push(`duplicate lesson file id: ${file.lessonId}`);
        continue;
      }
      lessonFileById.set(file.lessonId, file);
    }

    const seenLessonIds = new Set<string>();
    for (const info of manifestLessons) {
      if (!KRU_LESSON_SLUG_RE.test(info.id)) {
        errors.push(`lesson id does not match slug rule: ${info.id}`);
      }
      if (reservedLessons.has(info.id)) {
        errors.push(`lesson id collides with reserved bundled lesson: ${info.id}`);
      }
      if (seenLessonIds.has(info.id)) {
        errors.push(`duplicate lesson id in manifest: ${info.id}`);
      }
      seenLessonIds.add(info.id);

      const file = lessonFileById.get(info.id);
      if (!file) {
        errors.push(`manifest references missing lesson file: ${info.id}`);
        continue;
      }
      if (file.doc.id !== info.id) {
        errors.push(`lesson file ${info.id} doc.id (${file.doc.id}) does not match manifest id`);
      }
      for (const qid of file.doc.quiz) {
        const q = questionById.get(qid);
        if (!q) {
          errors.push(`lesson ${info.id} quiz references missing track question: ${qid}`);
        } else if (q.subjectId !== info.subjectId) {
          errors.push(`lesson ${info.id} quiz question ${qid} subjectId ${q.subjectId} != lesson subjectId ${info.subjectId}`);
        }
      }
      if (file.doc.practiceSetId && !mergedSetIds.has(file.doc.practiceSetId)) {
        errors.push(`lesson ${info.id} practiceSetId not found in merged sets: ${file.doc.practiceSetId}`);
      }
      if (file.doc.nextLessonId && !mergedLessonIds.has(file.doc.nextLessonId)) {
        errors.push(`lesson ${info.id} nextLessonId not found in merged lessons: ${file.doc.nextLessonId}`);
      }
    }
  }

  // Flashcards validation
  if (bundle.manifest.flashcardCount !== bundle.flashcards.cards.length) {
    errors.push(`manifest flashcardCount (${bundle.manifest.flashcardCount}) != flashcards.cards.length (${bundle.flashcards.cards.length})`);
  }
  const seenCardIds = new Set<string>();
  for (const card of bundle.flashcards.cards) {
    if (!isNonEmptyString(card.id)) errors.push('flashcard missing non-empty id');
    if (seenCardIds.has(card.id)) errors.push(`duplicate flashcard id: ${card.id}`);
    seenCardIds.add(card.id);
    if (!isNonEmptyString(card.front)) errors.push(`flashcard ${card.id} missing front`);
    if (!isNonEmptyString(card.back)) errors.push(`flashcard ${card.id} missing back`);
    if (card.majorId !== undefined && !isKruMajorId(card.majorId)) {
      errors.push(`flashcard ${card.id} has invalid majorId: ${String(card.majorId)}`);
    }
  }

  return errors;
}
