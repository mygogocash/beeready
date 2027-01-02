/**
 * The question packs with their answer key (content/packs), bundled into the Worker only. The
 * browser downloads the public copies from /packs, which have no answers or explanations (see
 * toPublicPack and scripts/build-packs.ts). So the server is the only place that can:
 * - score attempts (POST /api/attempts), and reveal a mock exam's answers after it is submitted;
 * - check one practice answer (GET /api/check);
 * - ground the AI tutor in a question's answer and explanation (POST /api/tutor), once it is revealed.
 */
import type { AnswerKey, AnswerReveal, Catalog, ExamInfo, KeyedPack, KeyedQuestion } from '@beeready/shared';

import catalogJson from '../../app/public/packs/catalog.v1.json';
import analyticJson from '../../../content/packs/ocsc-a/analytic.v2.json';
import civilJson from '../../../content/packs/ocsc-a/civil.v2.json';
import englishJson from '../../../content/packs/ocsc-a/english.v2.json';
import mock1Json from '../../../content/packs/ocsc-a/mock-1.v2.json';

export const catalog = catalogJson as unknown as Catalog;

/** Keyed by the catalog's pack path (the URL of the public copy). */
export const PACKS: Readonly<Record<string, KeyedPack>> = {
  '/packs/ocsc-a/analytic.v2.json': analyticJson as unknown as KeyedPack,
  '/packs/ocsc-a/english.v2.json': englishJson as unknown as KeyedPack,
  '/packs/ocsc-a/civil.v2.json': civilJson as unknown as KeyedPack,
  '/packs/ocsc-a/mock-1.v2.json': mock1Json as unknown as KeyedPack,
};

function lazyReadonlyMap<K, V>(get: () => ReadonlyMap<K, V>): ReadonlyMap<K, V> {
  return new Proxy(new Map<K, V>(), {
    get(_target, prop) {
      const real = get();
      const val = Reflect.get(real, prop, real);
      return typeof val === 'function' ? val.bind(real) : val;
    },
    has(_target, prop) {
      return Reflect.has(get(), prop);
    },
  });
}

let questionsCache: Map<string, KeyedQuestion> | null = null;
let answerKeyCache: Map<string, AnswerKey> | null = null;
let checkableCache: Set<string> | null = null;
let packVersionsCache: Map<string, number> | null = null;

function getQuestions(): ReadonlyMap<string, KeyedQuestion> {
  if (!questionsCache) {
    const map = new Map<string, KeyedQuestion>();
    for (const p of Object.values(PACKS)) {
      for (const q of p.questions) map.set(q.id, q);
    }
    questionsCache = map;
  }
  return questionsCache;
}

function getAnswerKey(): ReadonlyMap<string, AnswerKey> {
  if (!answerKeyCache) {
    const map = new Map<string, AnswerKey>();
    for (const [id, q] of getQuestions()) {
      map.set(id, { subjectId: q.subjectId, topicId: q.topicId, answerIndex: q.answerIndex, choices: q.choices });
    }
    answerKeyCache = map;
  }
  return answerKeyCache;
}

function getCheckable(): ReadonlySet<string> {
  if (!checkableCache) {
    const set = new Set<string>();
    for (const e of catalog.exams) {
      if (!e.available) continue;
      for (const s of e.subjects ?? []) {
        for (const q of PACKS[s.pack]?.questions ?? []) set.add(q.id);
      }
    }
    checkableCache = set;
  }
  return checkableCache;
}

function getPackVersions(): ReadonlyMap<string, number> {
  if (!packVersionsCache) {
    const map = new Map<string, number>();
    for (const p of Object.values(PACKS)) {
      for (const q of p.questions) map.set(q.id, p.version);
    }
    packVersionsCache = map;
  }
  return packVersionsCache;
}

export const answerKey: ReadonlyMap<string, AnswerKey> = lazyReadonlyMap(getAnswerKey);

/** IDs of the practice questions, sorted: the pool the free round draws from. */
export function practicePool(): string[] {
  return [...getCheckable()].sort();
}

export function checkableQuestion(id: string): KeyedQuestion | undefined {
  return getCheckable().has(id) ? getQuestions().get(id) : undefined;
}

/** The answer and explanation of a question, for the review of a set that was just scored. */
export function revealOf(id: string): AnswerReveal | undefined {
  const q = getQuestions().get(id);
  return q ? { answerIndex: q.answerIndex, explanation: q.explanation } : undefined;
}

/** A question with what the AI tutor needs around it (src/tutor.ts). Server only: it holds the key. */
export interface QuestionContext {
  question: KeyedQuestion;
  /** Version of the pack that holds the question: a changed question gets a new pack version. */
  packVersion: number;
  subjectTitle: string | null;
  topicTitle: string | null;
}

export function questionContext(id: string): QuestionContext | undefined {
  const question = getQuestions().get(id);
  const packVersion = getPackVersions().get(id);
  if (!question || packVersion === undefined) return undefined;
  const subject = catalog.exams.flatMap((e) => e.subjects ?? []).find((s) => s.id === question.subjectId);
  const topic = subject?.topics.find((t) => t.id === question.topicId);
  return { question, packVersion, subjectTitle: subject?.title ?? null, topicTitle: topic?.title ?? null };
}

export function getExam(examId: string): ExamInfo | undefined {
  return catalog.exams.find((e) => e.id === examId && e.available);
}

/** Question IDs a set may contain, or null when any practice question is allowed (drills). */
export function allowedQuestionIds(exam: ExamInfo, kind: string, setId: string): Set<string> | null | undefined {
  if (kind === 'lesson') {
    for (const s of exam.subjects ?? []) {
      const unit = s.units.find((u) => u.id === setId);
      if (unit) return new Set(unit.questionIds);
    }
    return undefined;
  }
  if (kind === 'placement') return setId === 'placement' ? new Set(exam.placement ?? []) : undefined;
  if (kind === 'mock') {
    const mock = exam.mocks?.find((m) => m.id === setId);
    const pack = mock ? PACKS[mock.pack] : undefined;
    return pack ? new Set(pack.questions.map((q) => q.id)) : undefined;
  }
  if (kind === 'drill') {
    if (setId !== 'drill') return undefined;
    const ids = (exam.subjects ?? []).flatMap((s) => PACKS[s.pack]?.questions.map((q) => q.id) ?? []);
    return new Set(ids);
  }
  return undefined;
}

export function mockTimeLimitSec(exam: ExamInfo, setId: string): number | undefined {
  const mock = exam.mocks?.find((m) => m.id === setId);
  return mock ? mock.minutes * 60 : undefined;
}
