/**
 * The private content bucket: one R2 bucket per environment (beeready-content-dev,
 * beeready-content-staging) holds the question bank, with the answer key, and the catalog. The git
 * repository holds only a synthetic fixture (content/fixture) for tests, CI and local development.
 *
 * Layout (every object but the pointer is immutable once written; old versions are never deleted,
 * so a device that is still on an older catalog keeps working):
 *
 *   catalog/current.json                      {"version": N, "publishedAt": "…", "released": […, N]}:
 *                                             the live version and every completed release
 *   catalog/v<N>.json                         Catalog version N
 *   keyed/packs/<exam>/<name>.v<M>.json       KeyedPack: questions with answerIndex and explanation
 *   public/packs/<exam>/<name>.v<M>.json      toPublicPack() of the same pack: no answers
 *
 * A catalog pack path such as "/packs/ocsc-a/analytic.v3.json" is also the URL the browser
 * downloads; the app Worker serves it from the public/ prefix only, never from keyed/.
 *
 * This module is pure (no I/O), so the Worker, the admin and the repository scripts share it. It
 * holds no content.
 */
import {
  ANSWER_FIELDS,
  type Catalog,
  type ExamInfo,
  type KeyedPack,
  type KeyedQuestion,
  type QuestionPack,
  toPublicPack,
} from './content';

/** Catalog embedded in clients before R2, still used by legacy attempts and saved mocks. */
export const LEGACY_CATALOG_VERSION = 2;

export const CURRENT_CATALOG_KEY = 'catalog/current.json';

/** catalog/current.json: which catalog version is live. */
export interface CurrentCatalog {
  version: number;
  /** ISO time of the publish that wrote it. */
  publishedAt: string;
  /**
   * Every completed release, oldest first, including `version`. The pointer is the commit point of
   * a publish, so a version whose objects an interrupted or losing publish left in the bucket is not
   * listed and is never served.
   */
  released: number[];
}

/**
 * The live version and the completed releases of a catalog/current.json value, or null when it is
 * malformed. A pointer written without `released` (a local seed made before the list existed)
 * counts as releasing its own version only.
 */
export function parseCurrentCatalog(value: unknown): { version: number; released: number[] } | null {
  if (!value || typeof value !== 'object') return null;
  const { version, released = [version] } = value as Partial<CurrentCatalog>;
  if (!isCatalogVersion(version) || !Array.isArray(released) || !released.every(isCatalogVersion)) return null;
  if (!released.includes(version)) return null;
  return { version, released: [...new Set(released)].sort((a, b) => a - b) };
}

/** The URL path of a pack, e.g. /packs/ocsc-a/analytic.v3.json (lowercase name, version suffix). */
export const PACK_PATH = /^\/packs\/[a-z0-9-]+\/[a-z0-9-]+\.v([1-9]\d{0,8})\.json$/;

export function isPackPath(path: string): boolean {
  return PACK_PATH.test(path);
}

/** The version in a pack path's file name, or undefined when the path is not a pack path. */
export function packPathVersion(path: string): number | undefined {
  const m = PACK_PATH.exec(path);
  return m ? Number(m[1]) : undefined;
}

export function isCatalogVersion(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}

export function catalogKey(version: number): string {
  if (!isCatalogVersion(version)) throw new Error(`invalid catalog version ${String(version)}`);
  return `catalog/v${version}.json`;
}

function packKey(prefix: 'keyed' | 'public', path: string): string {
  if (!isPackPath(path)) throw new Error(`invalid pack path ${path}`);
  return `${prefix}${path}`;
}

/** Where a pack's answer key lives. Server only. */
export const keyedPackKey = (path: string) => packKey('keyed', path);
/** Where the browser's copy of a pack lives. */
export const publicPackKey = (path: string) => packKey('public', path);

/** Every pack path of a catalog: each exam's subject packs, then its mock packs. */
export function catalogPackPaths(catalog: Catalog): string[] {
  return catalog.exams.flatMap((e) => [...(e.subjects ?? []).map((s) => s.pack), ...(e.mocks ?? []).map((m) => m.pack)]);
}

/** The text of a public pack object: toPublicPack() as `bun run packs` wrote it before the move. */
export function publicPackJson(pack: KeyedPack): string {
  return `${JSON.stringify(toPublicPack(pack), null, 2)}\n`;
}

/** Paths (like ".questions[3].answerIndex") of every answer field anywhere in a JSON value. */
export function answerFieldPaths(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => answerFieldPaths(v, `${path}[${i}]`));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => [
    ...((ANSWER_FIELDS as readonly string[]).includes(k) ? [`${path}.${k}`] : []),
    ...answerFieldPaths(v, `${path}.${k}`),
  ]);
}

/** Problems with one keyed question's answer key. */
export function keyProblems(q: KeyedQuestion): string[] {
  const problems: string[] = [];
  if (!Array.isArray(q.choices) || q.choices.length < 2) problems.push(`${q.id}: needs at least two choices`);
  if (!Number.isInteger(q.answerIndex) || q.answerIndex < 0 || q.answerIndex >= (q.choices?.length ?? 0)) {
    problems.push(`${q.id}: answerIndex ${String(q.answerIndex)} is not a choice`);
  }
  if (typeof q.explanation !== 'string' || !q.explanation.trim()) problems.push(`${q.id}: explanation is missing`);
  return problems;
}

/**
 * Problems that make a catalog and its packs unusable together, or [] when they fit:
 * - every pack the catalog names exists, its file name matches its `version`, and it belongs to
 *   the exam (and subject) that names it;
 * - every question's subject and topic exist, and a question ID appears in one pack only;
 * - units, placement and mock exams only use questions their packs hold, a unit's questions have
 *   one of the unit's topics, and a mock exam has exactly `questionCount` questions;
 * - with `keyed`, every question carries a valid answer key, and with `public`, none does.
 * `pack(path)` returns the pack at a catalog path (keyed or public), or undefined.
 */
export function contentProblems(
  catalog: Catalog,
  pack: (path: string) => QuestionPack | KeyedPack | undefined,
  form: 'keyed' | 'public',
): string[] {
  const problems: string[] = [];
  if (!isCatalogVersion(catalog?.version)) problems.push(`catalog version ${String(catalog?.version)} is not a positive integer`);
  if (!Array.isArray(catalog?.exams)) return [...problems, 'catalog has no exams'];
  const seen = new Map<string, string>();
  const check = (exam: ExamInfo, path: string, kind: 'subject' | 'mock', subjectId?: string) => {
    const where = `${exam.id} ${path}`;
    const version = packPathVersion(path);
    if (version === undefined) return problems.push(`${where}: not a pack path (/packs/<exam>/<name>.v<N>.json)`), undefined;
    const p = pack(path);
    if (!p) return problems.push(`${where}: pack is missing`), undefined;
    if (p.version !== version) problems.push(`${where}: pack version ${p.version} does not match the file name`);
    if (p.examId !== exam.id) problems.push(`${where}: pack belongs to exam ${p.examId}`);
    if (p.kind !== kind) problems.push(`${where}: pack kind is ${p.kind}, expected ${kind}`);
    if (subjectId && p.subjectId !== subjectId) problems.push(`${where}: pack subject is ${p.subjectId}, expected ${subjectId}`);
    if (!Array.isArray(p.questions) || !p.questions.length) return problems.push(`${where}: pack has no questions`), undefined;
    for (const q of p.questions) {
      const other = seen.get(q.id);
      if (other) problems.push(`${q.id}: in ${other} and ${path}`);
      seen.set(q.id, path);
      const subject = exam.subjects?.find((s) => s.id === q.subjectId);
      if (!subject || (subjectId && subject.id !== subjectId)) problems.push(`${q.id}: subject ${q.subjectId} does not fit ${where}`);
      else if (!subject.topics.some((t) => t.id === q.topicId)) problems.push(`${q.id}: topic ${q.topicId} is not a topic of ${subject.id}`);
      if (form === 'keyed') problems.push(...keyProblems(q as KeyedQuestion));
      else problems.push(...answerFieldPaths(q).map((f) => `${q.id}: answer field ${f.slice(1)} in a public pack`));
    }
    return new Map(p.questions.map((q) => [q.id, q.topicId]));
  };
  for (const exam of catalog.exams) {
    const practice = new Set<string>();
    for (const subject of exam.subjects ?? []) {
      const topics = check(exam, subject.pack, 'subject', subject.id) ?? new Map<string, string>();
      for (const id of topics.keys()) practice.add(id);
      for (const unit of subject.units) {
        for (const id of unit.questionIds) {
          const topic = topics.get(id);
          if (topic === undefined) problems.push(`${unit.id}: question ${id} is not in ${subject.pack}`);
          // A lesson practises and scores its unit's topics: a question moved to another topic of
          // the subject must also move to a unit of that topic.
          else if (!unit.topicIds.includes(topic)) problems.push(`${unit.id}: question ${id} has topic ${topic}, which is not a topic of the unit`);
        }
        for (const t of unit.topicIds) if (!subject.topics.some((x) => x.id === t)) problems.push(`${unit.id}: topic ${t} is not a topic of ${subject.id}`);
      }
    }
    for (const id of exam.placement ?? []) if (!practice.has(id)) problems.push(`${exam.id} placement: ${id} is not a practice question`);
    for (const mock of exam.mocks ?? []) {
      const ids = check(exam, mock.pack, 'mock');
      if (ids && ids.size !== mock.questionCount) problems.push(`${mock.id}: ${ids.size} questions, the catalog says ${mock.questionCount}`);
    }
  }
  return problems;
}

/** Every fixture question's prompt starts with this (content/fixture, scripts/make-fixture.ts). */
export const FIXTURE_PROMPT_PREFIX = 'ข้อทดสอบสมมติ';
/** Every fixture question's explanation starts with this. */
export const FIXTURE_EXPLANATION_PREFIX = 'คำอธิบายสมมติ';

/**
 * Questions of a keyed pack that do not look like the synthetic fixture: a real question committed
 * to content/fixture by mistake would be listed here (`bun run packs:check` fails on it).
 */
export function notFixtureQuestions(pack: KeyedPack): string[] {
  return pack.questions
    .filter((q) => !q.prompt.startsWith(FIXTURE_PROMPT_PREFIX) || !q.explanation.startsWith(FIXTURE_EXPLANATION_PREFIX))
    .map((q) => q.id);
}
