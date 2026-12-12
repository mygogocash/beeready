import type { Catalog, ExamInfo, MockInfo, Question, QuestionPack, SubjectInfo, UnitInfo } from '@beeready/shared';
import { useEffect, useState } from 'react';

import { isCatalogVersion } from '@beeready/shared';
export { LEGACY_CATALOG_VERSION } from '@beeready/shared';
import catalogStructure from '../../../../content/fixture/catalog.json';

export let catalog = catalogStructure as Catalog;
let catalogLoaded = false;
const catalogs = new Map<number, Catalog>();
const CURRENT_CATALOG_STORAGE = 'bee.catalog.current';

function storedCatalog(key: string): Catalog | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null') as Catalog | null;
    if (data && isCatalogVersion(data.version) && Array.isArray(data.exams)) return data;
  } catch {
    // Storage is optional.
  }
}

function rememberCatalog(data: Catalog, current = false): Catalog {
  catalogs.set(data.version, data);
  try {
    localStorage.setItem(`bee.catalog.${data.version}`, JSON.stringify(data));
    if (current) localStorage.setItem(CURRENT_CATALOG_STORAGE, JSON.stringify(data));
  } catch {
    // The catalog works in memory when storage is unavailable.
  }
  return data;
}

async function fetchCatalog(path: string): Promise<Catalog> {
  const res = await fetch(path);
  if (!res.ok) throw new Error('โหลดรายการข้อสอบไม่สำเร็จ');
  return res.json() as Promise<Catalog>;
}

export async function loadCatalog(): Promise<Catalog> {
  if (catalogLoaded) return catalog;
  try {
    catalog = rememberCatalog(await fetchCatalog('/packs/catalog.json'), true);
  } catch (error) {
    const saved = storedCatalog(CURRENT_CATALOG_STORAGE);
    if (!saved) throw error;
    catalog = rememberCatalog(saved);
  }
  catalogLoaded = true;
  return catalog;
}

export async function loadCatalogVersion(version: number): Promise<Catalog> {
  return catalogs.get(version) ?? rememberCatalog(
    storedCatalog(`bee.catalog.${version}`) ?? await fetchCatalog(`/packs/catalog.json?v=${version}`),
  );
}

/** The only exam available in v1: ก.พ. ภาค ก, ปริญญาตรี. */
export const DEFAULT_EXAM_ID = 'ocsc-a-bachelor';

export function getExam(examId: string = DEFAULT_EXAM_ID, source: Catalog = catalog): ExamInfo {
  const exam = source.exams.find((e) => e.id === examId && e.available) ?? source.exams.find((e) => e.id === DEFAULT_EXAM_ID);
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
  const [loaded, setLoaded] = useState<{ key: string | null; state: AsyncState<T> }>({ key: null, state: { status: 'loading' } });
  const state: AsyncState<T> = key === loaded.key ? loaded.state : { status: 'loading' };
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    setLoaded({ key, state: { status: 'loading' } });
    loader().then(
      (data) => !cancelled && setLoaded({ key, state: { status: 'ready', data } }),
      (e: unknown) => !cancelled && setLoaded({ key, state: { status: 'error', message: e instanceof Error ? e.message : String(e) } }),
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
