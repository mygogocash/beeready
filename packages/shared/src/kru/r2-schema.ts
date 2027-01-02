import type { KeyedQuestion } from '../content';
import type { KruFlashcard } from './api';
import type { KruLessonInfo, KruPartId, KruSetInfo } from './catalog';
import { type LessonDoc, validateLesson } from './lesson';
import { type KruMajorId, isKruMajorId } from './majors';
import { validateSafeSvg } from './svg-sanitize';

/**
 * Private R2 object layout and runtime validators for the Wave 2 ครูผู้ช่วย live question bank.
 *
 * The Worker reads these server-only shards from R2 and strips answer keys (`refRule`, `trapNote`,
 * `answerIndex`, `explanation`) before serving questions to the browser.
 */

export const KRU_R2_PREFIX = 'kru/live';
export const KRU_R2_PREFIX_RE = /^kru\/(?:live|releases\/[A-Za-z0-9][A-Za-z0-9._-]{0,63})$/;
export const KRU_R2_MANIFEST_KEY = 'kru/live/manifest.json';
export const KRU_R2_FLASHCARDS_KEY = 'kru/live/flashcards.json';

const KRU_RELEASE_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Same slug rule enforced by Payload Admin `Lessons` collection. */
export const KRU_LESSON_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

/** Slug rule for R2 track shard IDs to prevent path traversal or unexpected object keys. */
export const KRU_TRACK_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

export function isValidKruR2Prefix(prefix: unknown): prefix is string {
  return typeof prefix === 'string' && KRU_R2_PREFIX_RE.test(prefix) && !prefix.includes('..');
}

export function kruReleasePrefix(version: string): string {
  if (typeof version !== 'string' || !KRU_RELEASE_VERSION_RE.test(version) || version.includes('..')) {
    throw new Error(`invalid release version: ${String(version)}`);
  }
  return `kru/releases/${version}`;
}

function assertValidPrefix(prefix: string): string {
  if (!isValidKruR2Prefix(prefix)) {
    throw new Error(`invalid kru r2 prefix: ${String(prefix)}`);
  }
  return prefix;
}

export function kruFlashcardsKey(prefix: string = KRU_R2_PREFIX): string {
  return `${assertValidPrefix(prefix)}/flashcards.json`;
}

export function kruTrackKey(trackId: string, prefix: string = KRU_R2_PREFIX): string {
  if (typeof trackId !== 'string' || !KRU_TRACK_SLUG_RE.test(trackId)) {
    throw new Error(`invalid track id: ${String(trackId)}`);
  }
  return `${assertValidPrefix(prefix)}/tracks/${trackId}.json`;
}

export function kruLessonKey(lessonId: string, prefix: string = KRU_R2_PREFIX): string {
  if (typeof lessonId !== 'string' || !KRU_LESSON_SLUG_RE.test(lessonId)) {
    throw new Error(`invalid lesson id: ${String(lessonId)}`);
  }
  return `${assertValidPrefix(prefix)}/lessons/${lessonId}.json`;
}

export interface KruR2LessonFile {
  version: string;
  lessonId: string;
  updatedAt: string;
  doc: LessonDoc;
}

export interface KruR2TrackSummary {
  id: string;
  key: string;
  partId: KruPartId;
  subjectId: string;
  majorId?: KruMajorId;
  title?: string;
  questionCount: number;
  topicIds?: string[];
  /**
   * Kept only so old attempts can still look their questions up by id. A retired track never feeds
   * a set, the daily plan or a hint search.
   */
  retired?: boolean;
}

export interface KruR2Manifest {
  version: string;
  updatedAt: string;
  source: string;
  /** Optional immutable shard prefix (e.g. `kru/releases/<version>`). Defaults to `kru/live`. */
  releasePrefix?: string;
  totalQuestions: number;
  flashcardCount: number;
  lessonCount?: number;
  tracks: KruR2TrackSummary[];
  sets: KruSetInfo[];
  lessons?: KruLessonInfo[];
  /**
   * Set id -> the one track that holds exactly that set's questions, in order. A full set takes the
   * whole track; a subject set takes the track's questions of its subject. Sets listed here never
   * fall back to round-robin picking, so every full set has its own questions and real subject mix.
   */
  setTracks?: Record<string, string>;
}

export interface KruR2TrackShard {
  version: string;
  trackId: string;
  partId: KruPartId;
  subjectId: string;
  majorId?: KruMajorId;
  questions: KeyedQuestion[];
}

export interface KruR2FlashcardsFile {
  version: string;
  updatedAt: string;
  source?: string;
  cards: KruFlashcard[];
}

const PART_IDS = new Set<string>(['a', 'b', 'c']);
const SET_KINDS = new Set<string>(['subject', 'full', 'lesson']);
const LESSON_TIERS = new Set<string>(['prestudy', 'textbook', 'atlas']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

function isOptionalMajorId(value: unknown): boolean {
  return value === undefined || isKruMajorId(value);
}

function isTrackSummary(value: unknown, prefix: string = KRU_R2_PREFIX): value is KruR2TrackSummary {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.id) || !KRU_TRACK_SLUG_RE.test(value.id)) return false;
  if (!isNonEmptyString(value.key) || value.key !== kruTrackKey(value.id, prefix)) return false;
  if (typeof value.partId !== 'string' || !PART_IDS.has(value.partId)) return false;
  if (!isNonEmptyString(value.subjectId)) return false;
  if (!isOptionalMajorId(value.majorId)) return false;
  if (value.title !== undefined && typeof value.title !== 'string') return false;
  if (!isNonNegativeInt(value.questionCount)) return false;
  if (value.topicIds !== undefined && !isStringArray(value.topicIds)) return false;
  if (value.retired !== undefined && typeof value.retired !== 'boolean') return false;
  return true;
}

function isSetTracks(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every(isNonEmptyString);
}

function isSetInfo(value: unknown): value is KruSetInfo {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.id)) return false;
  if (typeof value.partId !== 'string' || !PART_IDS.has(value.partId)) return false;
  if (typeof value.kind !== 'string' || !SET_KINDS.has(value.kind)) return false;
  if (value.subjectId !== undefined && !isNonEmptyString(value.subjectId)) return false;
  if (!isOptionalMajorId(value.majorId)) return false;
  if (value.lessonId !== undefined && !isNonEmptyString(value.lessonId)) return false;
  if (value.kind === 'lesson' && !isNonEmptyString(value.lessonId)) return false;
  if (typeof value.number !== 'number' || !Number.isInteger(value.number) || value.number < 0) return false;
  if (value.order !== undefined && !isNonNegativeInt(value.order)) return false;
  if (!isNonEmptyString(value.title)) return false;
  if (!isNonNegativeInt(value.questionCount)) return false;
  if (!isStringArray(value.topicIds)) return false;
  if (value.minutes !== undefined && (typeof value.minutes !== 'number' || !Number.isFinite(value.minutes) || value.minutes <= 0)) return false;
  if (value.minutesConfirmed !== undefined && typeof value.minutesConfirmed !== 'boolean') return false;
  return true;
}

function isDifficulty(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5);
}

function isQuestionTable(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.caption !== undefined && typeof value.caption !== 'string') return false;
  if (!Array.isArray(value.header) || value.header.length === 0 || !value.header.every((h) => typeof h === 'string')) return false;
  if (!Array.isArray(value.rows)) return false;
  const headerLen = value.header.length;
  return value.rows.every((r) => Array.isArray(r) && r.length === headerLen && r.every((c) => typeof c === 'string'));
}

function isKeyedQuestion(value: unknown): value is KeyedQuestion {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.id)) return false;
  if (!isNonEmptyString(value.subjectId)) return false;
  if (!isNonEmptyString(value.topicId)) return false;
  if (!isNonEmptyString(value.prompt)) return false;
  if (!Array.isArray(value.choices) || value.choices.length < 2 || !value.choices.every((c) => typeof c === 'string')) return false;
  if (typeof value.answerIndex !== 'number' || !Number.isInteger(value.answerIndex)) return false;
  if (value.answerIndex < 0 || value.answerIndex >= value.choices.length) return false;
  if (typeof value.explanation !== 'string') return false;
  if (value.sample !== undefined && typeof value.sample !== 'boolean') return false;
  if (!isDifficulty(value.difficulty)) return false;
  if (value.refRule !== undefined && typeof value.refRule !== 'string') return false;
  if (value.trapNote !== undefined && typeof value.trapNote !== 'string') return false;
  if (value.hint !== undefined && typeof value.hint !== 'string') return false;
  if (value.passage !== undefined && typeof value.passage !== 'string') return false;
  if (value.table !== undefined && !isQuestionTable(value.table)) return false;
  if (value.steps !== undefined && !isStringArray(value.steps)) return false;
  if (value.calc !== undefined && !isStringArray(value.calc)) return false;
  if (value.diagram !== undefined) {
    if (!isRecord(value.diagram)) return false;
    if (typeof value.diagram.wide !== 'string' || typeof value.diagram.phone !== 'string') return false;
    if (validateSafeSvg(value.diagram.wide).length > 0 || validateSafeSvg(value.diagram.phone).length > 0) return false;
  }
  return true;
}

export function isKruLessonInfo(value: unknown): value is KruLessonInfo {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.id) || !KRU_LESSON_SLUG_RE.test(value.id)) return false;
  if (typeof value.partId !== 'string' || !PART_IDS.has(value.partId)) return false;
  if (!isNonEmptyString(value.subjectId)) return false;
  if (!isOptionalMajorId(value.majorId)) return false;
  if (value.tier !== undefined && (typeof value.tier !== 'string' || !LESSON_TIERS.has(value.tier))) return false;
  if (!isNonNegativeInt(value.order)) return false;
  if (!isNonEmptyString(value.title)) return false;
  if (typeof value.description !== 'string') return false;
  if (!isStringArray(value.topicIds)) return false;
  if (typeof value.ready !== 'boolean') return false;
  return true;
}

export function isKruR2Manifest(value: unknown): value is KruR2Manifest {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.version)) return false;
  if (!isNonEmptyString(value.updatedAt)) return false;
  if (!isNonEmptyString(value.source)) return false;
  if (!isNonNegativeInt(value.totalQuestions)) return false;
  if (!isNonNegativeInt(value.flashcardCount)) return false;
  if (value.lessonCount !== undefined && !isNonNegativeInt(value.lessonCount)) return false;
  if (value.releasePrefix !== undefined && !isValidKruR2Prefix(value.releasePrefix)) return false;
  const prefix = value.releasePrefix ?? KRU_R2_PREFIX;
  if (!Array.isArray(value.tracks) || !value.tracks.every((t) => isTrackSummary(t, prefix))) return false;
  if (!Array.isArray(value.sets) || !value.sets.every(isSetInfo)) return false;
  if (value.lessons !== undefined && (!Array.isArray(value.lessons) || !value.lessons.every(isKruLessonInfo))) return false;
  if (value.setTracks !== undefined && !isSetTracks(value.setTracks)) return false;
  return true;
}

export function isKruR2LessonFile(value: unknown): value is KruR2LessonFile {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.version)) return false;
  if (!isNonEmptyString(value.lessonId) || !KRU_LESSON_SLUG_RE.test(value.lessonId)) return false;
  if (!isNonEmptyString(value.updatedAt)) return false;
  if (!isRecord(value.doc)) return false;
  if (value.doc.id !== value.lessonId) return false;
  return validateLesson(value.doc as unknown as LessonDoc).length === 0;
}

export function isKruR2TrackShard(value: unknown): value is KruR2TrackShard {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.version)) return false;
  if (!isNonEmptyString(value.trackId) || !KRU_TRACK_SLUG_RE.test(value.trackId)) return false;
  if (typeof value.partId !== 'string' || !PART_IDS.has(value.partId)) return false;
  if (!isNonEmptyString(value.subjectId)) return false;
  if (!isOptionalMajorId(value.majorId)) return false;
  if (!Array.isArray(value.questions) || !value.questions.every(isKeyedQuestion)) return false;
  return true;
}
