/**
 * The question packs with their answer key (content/packs), bundled into the Worker only. The
 * browser downloads the public copies from /packs, which have no answers or explanations (see
 * toPublicPack and scripts/build-packs.ts). So the server is the only place that can:
 * - score attempts (POST /api/attempts), and reveal a mock exam's answers after it is submitted;
 * - check one practice answer (GET /api/check), or a mock question once it is in the user's
 *   review queue (a submitted mock has revealed it).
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

const questions: ReadonlyMap<string, KeyedQuestion> = new Map(
  Object.values(PACKS).flatMap((p) => p.questions.map((q) => [q.id, q] as const)),
);

export const answerKey: ReadonlyMap<string, AnswerKey> = new Map(
  [...questions].map(([id, q]) => [id, { subjectId: q.subjectId, topicId: q.topicId, answerIndex: q.answerIndex, choices: q.choices }]),
);

/**
 * Practice questions (the subject packs of available exams): the only ones GET /api/check answers.
 * Mock-exam questions are left out, so a mock's answers are revealed only after it is submitted.
 */
const checkable: ReadonlySet<string> = new Set(
  catalog.exams
    .filter((e) => e.available)
    .flatMap((e) => (e.subjects ?? []).flatMap((s) => PACKS[s.pack]?.questions.map((q) => q.id) ?? [])),
);

export function checkableQuestion(id: string): KeyedQuestion | undefined {
  return checkable.has(id) ? questions.get(id) : undefined;
}

/** True for practice questions: anyone may check them, so a review may hold them without condition. */
export function isPracticeQuestion(id: string): boolean {
  return checkable.has(id);
}

/**
 * Mock-exam questions of available exams. One can be checked (GET /api/check) or reviewed only by a
 * user whose review queue holds it, which needs a submitted mock that revealed it.
 */
const mockOnly: ReadonlySet<string> = new Set(
  catalog.exams
    .filter((e) => e.available)
    .flatMap((e) => (e.mocks ?? []).flatMap((m) => PACKS[m.pack]?.questions.map((q) => q.id) ?? []))
    .filter((id) => !checkable.has(id)),
);

export function mockQuestion(id: string): KeyedQuestion | undefined {
  return mockOnly.has(id) ? questions.get(id) : undefined;
}

/** True for any question of an available exam (practice or mock): what a review queue may hold. */
export function isKnownQuestion(id: string): boolean {
  return checkable.has(id) || mockOnly.has(id);
}

/** The answer and explanation of a question, for the review of a set that was just scored. */
export function revealOf(id: string): AnswerReveal | undefined {
  const q = questions.get(id);
  return q ? { answerIndex: q.answerIndex, explanation: q.explanation } : undefined;
}

export function getExam(examId: string): ExamInfo | undefined {
  return catalog.exams.find((e) => e.id === examId && e.available);
}

/** Question IDs a set may contain (for drills and reviews: the pool they may pick from). */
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
  if (kind === 'review') {
    // Any question of the exam, practice or mock. The user's Durable Object then accepts mock
    // questions only when they are in the user's review queue (a submitted mock revealed them).
    if (setId !== 'review') return undefined;
    const packs = [...(exam.subjects ?? []).map((s) => s.pack), ...(exam.mocks ?? []).map((m) => m.pack)];
    return new Set(packs.flatMap((p) => PACKS[p]?.questions.map((q) => q.id) ?? []));
  }
  return undefined;
}

export function mockTimeLimitSec(exam: ExamInfo, setId: string): number | undefined {
  const mock = exam.mocks?.find((m) => m.id === setId);
  return mock ? mock.minutes * 60 : undefined;
}
