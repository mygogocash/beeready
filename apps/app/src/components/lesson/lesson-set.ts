import type { ExamInfo, Question, ReviewSchedule } from '@beeready/shared';

import { findUnitInfo, loadAllPractice, loadQuestions, shuffle } from '@/lib/content';

/** Questions in a weak-topic drill or a quick practice set. */
export const DRILL_SIZE = 10;

/** What /lesson (or /review) plays, resolved from the query string. */
export interface LessonSet {
  /** Stable key for useAsync (the loaded pool depends only on this). */
  key: string;
  kind: 'lesson' | 'drill' | 'review';
  /** Unit ID for unit lessons, "drill" or "review" otherwise. */
  setId: string;
  /** Thai title: the unit title, "ฝึกจุดอ่อน", "ฝึกเร็ว" or "ทบทวนข้อที่ผิด". */
  title: string;
  /** Unit lessons: the subject's short title. */
  subjectTitle?: string;
  /** Loads the candidate pool (cached packs). */
  load: () => Promise<Question[]>;
  /** Picks the questions to play from the pool. Drills shuffle, so a new call gives a new set. */
  pick: (pool: readonly Question[]) => Question[];
  /**
   * Reviews: the questions of this set that were due when it started, with their schedules (from
   * GET /api/review). A correct answer moves only these on (see nextReview).
   */
  due?: ReadonlyMap<string, ReviewSchedule>;
}

type Param = string | string[] | undefined;

function firstParam(p: Param): string | undefined {
  const v = Array.isArray(p) ? p[0] : p;
  return v?.trim() || undefined;
}

/** null = the query string names no valid set (unknown unit, no known topic, unknown mode). */
export function resolveLessonSet(
  exam: ExamInfo,
  params: { unit?: Param; topics?: Param; mode?: Param },
): LessonSet | null {
  const unitId = firstParam(params.unit);
  if (unitId) {
    const info = findUnitInfo(exam, unitId);
    if (!info) return null;
    const ids = info.unit.questionIds;
    return {
      key: `unit:${exam.id}:${unitId}`,
      kind: 'lesson',
      setId: unitId,
      title: info.unit.title,
      subjectTitle: info.subject.shortTitle,
      load: () => loadQuestions(exam, ids),
      pick: (pool) => pool.slice(),
    };
  }

  const topicsRaw = Array.isArray(params.topics) ? params.topics.join(',') : params.topics;
  if (topicsRaw !== undefined) {
    const known = new Set((exam.subjects ?? []).flatMap((s) => s.topics.map((t) => t.id)));
    const topics = [...new Set(topicsRaw.split(',').map((t) => t.trim()))].filter((t) => known.has(t));
    if (topics.length === 0) return null;
    const wanted = new Set(topics);
    return {
      key: `topics:${exam.id}:${topics.slice().sort().join(',')}`,
      kind: 'drill',
      setId: 'drill',
      title: 'ฝึกจุดอ่อน',
      load: async () => (await loadAllPractice(exam)).filter((q) => wanted.has(q.topicId)),
      pick: (pool) => shuffle(pool).slice(0, DRILL_SIZE),
    };
  }

  if (firstParam(params.mode) === 'quick') {
    return {
      key: `quick:${exam.id}`,
      kind: 'drill',
      setId: 'drill',
      title: 'ฝึกเร็ว',
      load: () => loadAllPractice(exam),
      pick: (pool) => shuffle(pool).slice(0, DRILL_SIZE),
    };
  }

  return null;
}
