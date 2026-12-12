import type { Catalog, ExamInfo, MockInfo, Question, QuestionPack, SubjectInfo, UnitInfo } from '@beeready/shared';
import { useEffect, useState } from 'react';

import catalogJson from '../../public/packs/catalog.v1.json';

/**
 * Content access. The catalog (exam structure, units, mocks) is bundled; question packs are
 * fetched from /packs/... (cached by the browser and the edge, see public/_headers) and kept in
 * memory for the session.
 */
export const catalog = catalogJson as unknown as Catalog;

/** The only exam available in v1: ก.พ. ภาค ก, ปริญญาตรี. */
export const DEFAULT_EXAM_ID = 'ocsc-a-bachelor';

export function getExam(examId: string = DEFAULT_EXAM_ID): ExamInfo {
  const exam = catalog.exams.find((e) => e.id === examId && e.available) ?? catalog.exams.find((e) => e.id === DEFAULT_EXAM_ID);
  if (!exam) throw new Error('catalog has no default exam');
  return exam;
}

export function subjectsOf(exam: ExamInfo): SubjectInfo[] {
  return exam.subjects ?? [];
}

export function findSubject(exam: ExamInfo, subjectId: string): SubjectInfo | undefined {
  return exam.subjects?.find((s) => s.id === subjectId);
}

export function findUnitInfo(exam: ExamInfo, unitId: string): { unit: UnitInfo; subject: SubjectInfo; index: number } | undefined {
  for (const subject of exam.subjects ?? []) {
    const index = subject.units.findIndex((u) => u.id === unitId);
    if (index >= 0) return { unit: subject.units[index], subject, index };
  }
  return undefined;
}

export function findMock(exam: ExamInfo, mockId: string): MockInfo | undefined {
  return exam.mocks?.find((m) => m.id === mockId);
}

/** Subject pack path for a practice question ID (every practice question belongs to one unit). */
export function packPathOf(exam: ExamInfo, questionId: string): string | undefined {
  for (const s of exam.subjects ?? []) {
    if (s.units.some((u) => u.questionIds.includes(questionId))) return s.pack;
  }
  return undefined;
}

const packCache = new Map<string, Promise<QuestionPack>>();

export function loadPack(path: string): Promise<QuestionPack> {
  let p = packCache.get(path);
  if (!p) {
    p = fetch(path, { credentials: 'same-origin' }).then(async (res) => {
      if (!res.ok) throw new Error(`โหลดชุดข้อสอบไม่สำเร็จ (${res.status})`);
      return (await res.json()) as QuestionPack;
    });
    p.catch(() => packCache.delete(path));
    packCache.set(path, p);
  }
  return p;
}

/** Loads practice questions by ID, in the given order, from whichever subject packs hold them. */
export async function loadQuestions(exam: ExamInfo, ids: readonly string[]): Promise<Question[]> {
  const paths = [...new Set(ids.map((id) => packPathOf(exam, id)).filter((p): p is string => !!p))];
  const packs = await Promise.all(paths.map(loadPack));
  const byId = new Map(packs.flatMap((p) => p.questions).map((q) => [q.id, q]));
  return ids.map((id) => byId.get(id)).filter((q): q is Question => !!q);
}

/**
 * Loads questions by ID, in the given order, from the subject packs or the mock packs (a review can
 * hold both). IDs found in no pack are left out.
 */
export async function loadAnyQuestions(exam: ExamInfo, ids: readonly string[]): Promise<Question[]> {
  const practice = ids.filter((id) => packPathOf(exam, id));
  const other = ids.length > practice.length;
  const [fromSubjects, mockPacks] = await Promise.all([
    loadQuestions(exam, practice),
    other ? Promise.all((exam.mocks ?? []).map((m) => loadPack(m.pack))) : Promise.resolve([]),
  ]);
  const byId = new Map([...fromSubjects, ...mockPacks.flatMap((p) => p.questions)].map((q) => [q.id, q]));
  return ids.map((id) => byId.get(id)).filter((q): q is Question => !!q);
}

/** All practice questions of the exam (the three subject packs). */
export async function loadAllPractice(exam: ExamInfo): Promise<Question[]> {
  const packs = await Promise.all(subjectsOf(exam).map((s) => loadPack(s.pack)));
  return packs.flatMap((p) => p.questions);
}

export type AsyncState<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

/**
 * Runs an async loader on mount (and when `key` changes). `retry()` runs it again.
 * The loader is read through a ref-free closure keyed by `key`, so pass a stable key.
 */
export function useAsync<T>(key: string | null, loader: () => Promise<T>): AsyncState<T> & { retry: () => void } {
  const [state, setState] = useState<AsyncState<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    setState({ status: 'loading' });
    loader().then(
      (data) => !cancelled && setState({ status: 'ready', data }),
      (e: unknown) => !cancelled && setState({ status: 'error', message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/** Fisher-Yates shuffle (returns a new array). */
export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
