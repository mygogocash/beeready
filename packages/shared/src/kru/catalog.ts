/**
 * ครูผู้ช่วย (assistant teacher) exam: the structure behind the new designs.
 *
 * The exam has three parts (ภาค). Unlike the ก.พ. exam, a candidate passes a part with 60% of
 * that part's marks: subjects inside a part offset each other (ก.ค.ศ. ว14/2566). Every candidate
 * takes every part, so there is no "pick a part" step.
 *
 * ภาค ก and ข are lessons + practice sets. ภาค ค is the interview and portfolio, which has its own
 * format later (portfolio references and interview questions to practise).
 */

import { type KruMajorId, isKruMajorId } from './majors';

export type KruPartId = 'a' | 'b' | 'c';

export interface KruCatalog {
  /** Bumped whenever the structure changes. */
  version: number;
  examId: string;
  title: string;
  /** Pass mark of every part, in percent of the part's marks. */
  passPct: number;
  parts: KruPart[];
  lessons: KruLessonInfo[];
  sets: KruSetInfo[];
}

export interface KruPart {
  id: KruPartId;
  /** "ภาค ก." */
  title: string;
  /** One line under the title. */
  subtitle: string;
  fullMarks: number;
  /** false = the part shows "เร็ว ๆ นี้" (its content is not written yet). */
  contentReady: boolean;
  /** 'study' parts have lessons and sets; 'portfolio' (ภาค ค) has references and interview practice. */
  format: 'study' | 'portfolio';
  subjects: KruSubject[];
}

export interface KruSubject {
  id: string;
  partId: KruPartId;
  /** Full title, e.g. "ความสามารถในการคิดวิเคราะห์". */
  title: string;
  /** Short label for chips and filters, e.g. "Analysis". */
  shortTitle: string;
  fullMarks: number;
  /** Optional subject-specific pass mark (percent); falls back to catalog.passPct. */
  passPct?: number;
  topics: { id: string; title: string }[];
}

export type KruLessonTier = 'prestudy' | 'textbook' | 'atlas';

/** One lesson (knowledge page). Its text is a LessonDoc (lesson.ts), fetched by id. */
export interface KruLessonInfo {
  id: string;
  partId: KruPartId;
  subjectId: string;
  /** Major-specific lessons only (วิชาเอก). */
  majorId?: KruMajorId;
  /** Content tier for badges and filtering. */
  tier?: KruLessonTier;
  /** Order inside the part's full list ("Overall" runs first to last). */
  order: number;
  title: string;
  /** One line under the title on the lesson card. */
  description: string;
  topicIds: string[];
  /** false = listed but its text is not written yet (the card shows "เร็ว ๆ นี้"). */
  ready: boolean;
}

/** 'lesson' sets drill one lesson (20 questions) and are listed on that lesson's page. */
export type KruSetKind = 'subject' | 'full' | 'lesson';

/**
 * One timed sitting of a full set. The real ภาค ก runs as three separate sittings, one per subject,
 * each with its own clock (ว14/2566 round schedule). `questions` is the official size of the sitting.
 */
export interface KruSitting {
  subjectId: string;
  questions: number;
  minutes: number;
}

/** Marks per question in the real ภาค ก: 100 questions, 200 marks. */
export const KRU_MARKS_PER_QUESTION = 2;

/**
 * ภาค ก full set, as the real exam: คิดวิเคราะห์ 50 questions in 150 min (09.00-11.30), English 25 in
 * 90 min (13.00-14.30), ข้าราชการที่ดี 25 in 60 min (15.30-16.30). 100 questions, 200 marks, 300 min.
 * ว14/2566 (หลักสูตร ภาค ก, p.7) fixes only the marks per subject (100/50/50) and the pass rule; it gives no
 * question counts or times (the exam runner sets those, ข้อ 8.2/9.1). The counts and times here come from
 * tutoring sites, so they stay unconfirmed (minutesConfirmed false) and editable in admin.
 */
export const KRU_PART_A_SITTINGS: readonly KruSitting[] = [
  { subjectId: 'a-analysis', questions: 50, minutes: 150 },
  { subjectId: 'a-english', questions: 25, minutes: 90 },
  { subjectId: 'a-teacher', questions: 25, minutes: 60 },
];
export const KRU_PART_A_FULL_QUESTIONS = 100;
export const KRU_PART_A_FULL_MINUTES = 300;

/** One practice set. A 'full' set is the whole part (สอบชุดเต็ม) and has a fixed, locked time. */
export interface KruSetInfo {
  id: string;
  partId: KruPartId;
  kind: KruSetKind;
  /** 'subject' sets only. */
  subjectId?: string;
  /** Major-specific practice sets only (วิชาเอก). */
  majorId?: KruMajorId;
  /** 'lesson' sets only: the lesson this set drills. */
  lessonId?: string;
  /** Number shown as "ชุดที่ N" inside its subject (or among the part's full sets). */
  number: number;
  /**
   * Optional list position: sets with a lower `order` come first, sets without one follow by
   * number. Lets the best sets lead the list without changing their number (the number stays
   * the set's name).
   */
  order?: number;
  title: string;
  questionCount: number;
  topicIds: string[];
  /**
   * Full sets only: the real sitting's length. Locked in the intro. Placeholder until the real
   * announcement is read (minutesConfirmed false shows "ตัวเลขสมมติ").
   */
  minutes?: number;
  minutesConfirmed?: boolean;
  /** Full sets only: the separate timed sittings, their minutes adding up to `minutes`. */
  sittings?: KruSitting[];
}

export function kruPart(catalog: KruCatalog, partId: string): KruPart | undefined {
  return catalog.parts.find((p) => p.id === partId);
}

export function kruSubject(catalog: KruCatalog, subjectId: string): KruSubject | undefined {
  for (const p of catalog.parts) {
    const s = p.subjects.find((x) => x.id === subjectId);
    if (s) return s;
  }
  return undefined;
}

export function kruLesson(catalog: KruCatalog, lessonId: string): KruLessonInfo | undefined {
  return catalog.lessons.find((l) => l.id === lessonId);
}

export function kruSet(catalog: KruCatalog, setId: string): KruSetInfo | undefined {
  return catalog.sets.find((s) => s.id === setId);
}

/** A part's lessons in "Overall" order, optionally for one subject (the filter on the ภาค page). */
export function lessonsOf(catalog: KruCatalog, partId: KruPartId, subjectId?: string): KruLessonInfo[] {
  return catalog.lessons
    .filter((l) => l.partId === partId && (!subjectId || l.subjectId === subjectId))
    .sort((a, b) => a.order - b.order);
}

/** List order inside one group: an `order` first (lowest leads), then the rest by number. */
function byListOrder(a: KruSetInfo, b: KruSetInfo): number {
  const ao = a.order ?? Number.POSITIVE_INFINITY;
  const bo = b.order ?? Number.POSITIVE_INFINITY;
  return ao === bo ? a.number - b.number : ao < bo ? -1 : 1;
}

/** A part's sets: full sets first, then subject sets by subject order; inside a group by `order`, then number. */
export function setsOf(catalog: KruCatalog, partId: KruPartId, subjectId?: string): KruSetInfo[] {
  const part = kruPart(catalog, partId);
  const subjectOrder = new Map(part?.subjects.map((s, i) => [s.id, i]) ?? []);
  return catalog.sets
    .filter((s) => s.partId === partId && s.kind !== 'lesson' && (!subjectId || s.subjectId === subjectId))
    .sort(
      (a, b) =>
        (a.kind === 'full' ? -1 : subjectOrder.get(a.subjectId ?? '') ?? 99) -
          (b.kind === 'full' ? -1 : subjectOrder.get(b.subjectId ?? '') ?? 99) || byListOrder(a, b),
    );
}

/** A lesson's own practice sets (kind 'lesson'), in order. They are listed on the lesson page, not with the part's sets. */
export function lessonSetsOf(catalog: KruCatalog, lessonId: string): KruSetInfo[] {
  return catalog.sets.filter((s) => s.kind === 'lesson' && s.lessonId === lessonId).sort(byListOrder);
}

/** Structural problems in a catalog (empty when fine). Used by tests and by the content build. */
export function validateKruCatalog(catalog: KruCatalog): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const unique = (id: string, what: string) => {
    if (ids.has(id)) errors.push(`duplicate id ${id} (${what})`);
    ids.add(id);
  };
  const topics = new Map<string, string>();
  for (const part of catalog.parts) {
    const marks = part.subjects.reduce((n, s) => n + s.fullMarks, 0);
    if (part.subjects.length && marks !== part.fullMarks) {
      errors.push(`part ${part.id}: subjects add up to ${marks}, not ${part.fullMarks}`);
    }
    for (const s of part.subjects) {
      unique(s.id, 'subject');
      if (s.partId !== part.id) errors.push(`subject ${s.id} says part ${s.partId}, listed in ${part.id}`);
      for (const t of s.topics) {
        unique(t.id, 'topic');
        topics.set(t.id, s.id);
      }
    }
  }
  for (const l of catalog.lessons) {
    unique(l.id, 'lesson');
    const s = kruSubject(catalog, l.subjectId);
    if (!s || s.partId !== l.partId) errors.push(`lesson ${l.id}: unknown subject ${l.subjectId} in part ${l.partId}`);
    if (l.majorId !== undefined && !isKruMajorId(l.majorId)) errors.push(`lesson ${l.id}: unknown major ${String(l.majorId)}`);
    for (const t of l.topicIds) if (topics.get(t) !== l.subjectId) errors.push(`lesson ${l.id}: topic ${t} not in ${l.subjectId}`);
  }
  for (const set of catalog.sets) {
    unique(set.id, 'set');
    if (!kruPart(catalog, set.partId)) errors.push(`set ${set.id}: unknown part ${set.partId}`);
    if (set.kind === 'full') {
      if (set.subjectId) errors.push(`set ${set.id}: a full set has no subject`);
      if (!set.minutes || set.minutes <= 0) errors.push(`set ${set.id}: a full set needs minutes`);
      if (set.sittings?.length) {
        const sum = set.sittings.reduce((n, x) => n + x.minutes, 0);
        if (sum !== set.minutes) errors.push(`set ${set.id}: sittings add up to ${sum} min, not ${set.minutes}`);
        for (const x of set.sittings) {
          const sub = kruSubject(catalog, x.subjectId);
          if (!sub || sub.partId !== set.partId) errors.push(`set ${set.id}: sitting for unknown subject ${x.subjectId}`);
        }
      }
    } else {
      const s = set.subjectId ? kruSubject(catalog, set.subjectId) : undefined;
      if (!s || s.partId !== set.partId) errors.push(`set ${set.id}: unknown subject ${set.subjectId}`);
      for (const t of set.topicIds) if (topics.get(t) !== set.subjectId) errors.push(`set ${set.id}: topic ${t} not in ${set.subjectId}`);
    }
    if (set.questionCount <= 0) errors.push(`set ${set.id}: no questions`);
  }
  return errors;
}
