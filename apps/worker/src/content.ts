/**
 * The question packs, bundled into the Worker so attempts are scored on the server from the same
 * JSON the app downloads from /packs. The client's own scoring is only for instant feedback.
 */
import type { AnswerKey, Catalog, ExamInfo, QuestionPack } from '@beeready/shared';

import catalogJson from '../../app/public/packs/catalog.v1.json';
import analyticJson from '../../app/public/packs/ocsc-a/analytic.v1.json';
import civilJson from '../../app/public/packs/ocsc-a/civil.v1.json';
import englishJson from '../../app/public/packs/ocsc-a/english.v1.json';
import mock1Json from '../../app/public/packs/ocsc-a/mock-1.v1.json';

export const catalog = catalogJson as unknown as Catalog;

const PACKS: Record<string, QuestionPack> = {
  '/packs/ocsc-a/analytic.v1.json': analyticJson as unknown as QuestionPack,
  '/packs/ocsc-a/english.v1.json': englishJson as unknown as QuestionPack,
  '/packs/ocsc-a/civil.v1.json': civilJson as unknown as QuestionPack,
  '/packs/ocsc-a/mock-1.v1.json': mock1Json as unknown as QuestionPack,
};

export const answerKey: ReadonlyMap<string, AnswerKey> = new Map(
  Object.values(PACKS).flatMap((p) =>
    p.questions.map((q) => [q.id, { subjectId: q.subjectId, topicId: q.topicId, answerIndex: q.answerIndex, choices: q.choices }] as const),
  ),
);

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
