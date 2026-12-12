/**
 * The question bank with its answer key, read at runtime from the private content bucket (R2,
 * binding CONTENT; layout in packages/shared/src/content-bucket.ts). Nothing of it is bundled into
 * the Worker or the app. The browser downloads the public copies from /packs (see public-packs.ts),
 * which have no answers or explanations, so the server is the only place that can:
 * - score attempts (POST /api/attempts), and reveal a mock exam's answers after it is submitted;
 * - check one practice answer (GET /api/check).
 *
 * A Content is one catalog version with its keyed packs: immutable, so it is cached per version in
 * memory (per isolate) and in the Cache API (per data centre). Requests may name the version they
 * were played on (catalogVersion); older versions stay in the bucket, so a set started before a
 * publish is checked and scored against the questions it showed. Which version is live, and which
 * versions are completed releases, comes from catalog/current.json, re-read at most every
 * CURRENT_TTL_MS. Only completed releases are served: objects an interrupted or losing publish left
 * in the bucket are never reachable.
 */
import {
  type AnswerKey,
  type AnswerReveal,
  CURRENT_CATALOG_KEY,
  LEGACY_CATALOG_VERSION,
  type Catalog,
  type ExamInfo,
  type KeyedPack,
  type KeyedQuestion,
  catalogKey,
  catalogPackPaths,
  contentProblems,
  isCatalogVersion,
  keyedPackKey,
  parseCurrentCatalog,
} from '@beeready/shared';

import type { Env } from './env';

/** The bucket is empty, unreachable or holds an unusable version: the API answers 503. */
export class ContentUnavailableError extends Error {
  override name = 'ContentUnavailableError';
}

/** True for a ContentUnavailableError, also one rethrown by a Durable Object RPC (which keeps the name only). */
export function isContentUnavailable(e: unknown): e is Error {
  return e instanceof ContentUnavailableError || (e instanceof Error && e.name === 'ContentUnavailableError');
}

export class Content {
  readonly version: number;
  private readonly packs: ReadonlyMap<string, KeyedPack>;
  private readonly questions: ReadonlyMap<string, KeyedQuestion>;
  private readonly packVersions: ReadonlyMap<string, number>;
  /**
   * Practice questions (the subject packs of available exams): the only ones GET /api/check answers.
   * Mock-exam questions are left out, so a mock's answers are revealed only after it is submitted.
   */
  private readonly checkable: ReadonlySet<string>;

  /** Throws ContentUnavailableError when the packs do not fit the catalog. */
  constructor(
    readonly catalog: Catalog,
    packs: ReadonlyMap<string, KeyedPack>,
  ) {
    const problems = contentProblems(catalog, (path) => packs.get(path), 'keyed');
    if (problems.length) throw new ContentUnavailableError(`catalog v${catalog.version}: ${problems.slice(0, 5).join('; ')}`);
    this.version = catalog.version;
    this.packs = packs;
    this.questions = new Map([...packs.values()].flatMap((p) => p.questions.map((q) => [q.id, q] as const)));
    this.packVersions = new Map([...packs.values()].flatMap((p) => p.questions.map((q) => [q.id, p.version] as const)));
    this.checkable = new Set(
      catalog.exams
        .filter((e) => e.available)
        .flatMap((e) => (e.subjects ?? []).flatMap((s) => packs.get(s.pack)?.questions.map((q) => q.id) ?? [])),
    );
  }

  /** Any question of this version, practice or mock. */
  hasQuestion(id: string): boolean {
    return this.questions.has(id);
  }

  answerKey(id: string): AnswerKey | undefined {
    const q = this.questions.get(id);
    return q ? { subjectId: q.subjectId, topicId: q.topicId, answerIndex: q.answerIndex, choices: q.choices } : undefined;
  }

  checkableQuestion(id: string): KeyedQuestion | undefined {
    return this.checkable.has(id) ? this.questions.get(id) : undefined;
  }

  /** The answer and explanation of a question, for the review of a set that was just scored. */
  revealOf(id: string): AnswerReveal | undefined {
    const q = this.questions.get(id);
    return q ? { answerIndex: q.answerIndex, explanation: q.explanation } : undefined;
  }

  /** Version of the pack that holds a question in this catalog version. */
  questionPackVersion(id: string): number | undefined {
    return this.packVersions.get(id);
  }

  getExam(examId: string): ExamInfo | undefined {
    return this.catalog.exams.find((e) => e.id === examId && e.available);
  }

  /** Question IDs a set may contain (for drills: the practice pool they may pick from). */
  allowedQuestionIds(exam: ExamInfo, kind: string, setId: string): Set<string> | undefined {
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
      const pack = mock ? this.packs.get(mock.pack) : undefined;
      return pack ? new Set(pack.questions.map((q) => q.id)) : undefined;
    }
    if (kind === 'drill') {
      if (setId !== 'drill') return undefined;
      return new Set((exam.subjects ?? []).flatMap((s) => this.packs.get(s.pack)?.questions.map((q) => q.id) ?? []));
    }
    return undefined;
  }

  mockTimeLimitSec(exam: ExamInfo, setId: string): number | undefined {
    const mock = exam.mocks?.find((m) => m.id === setId);
    return mock ? mock.minutes * 60 : undefined;
  }
}

// ---- loading, with an in-memory and a Cache API cache ----------------------------------------------

type ContentEnv = Pick<Env, 'CONTENT' | 'BETTER_AUTH_URL'>;

/** How long an isolate trusts its copy of catalog/current.json (a publish is live within ~2x this). */
export const CURRENT_TTL_MS = 30_000;
/** Catalog versions kept in memory per isolate. */
const MAX_VERSIONS = 8;
/** Edge cache lifetime of immutable objects (catalog versions, packs). */
const IMMUTABLE_CACHE = 'max-age=86400';
/** The Cache API cache that holds bucket objects (never the default cache, which serves requests). */
export const CONTENT_CACHE = 'beeready-content';

/** catalog/current.json: the live version and every completed release. */
interface Pointer {
  version: number;
  released: ReadonlySet<number>;
}

let current: { at: number; pointer: Promise<Pointer> } | null = null;
const versions = new Map<number, Promise<Content | null>>();
/** Part of every Cache API key; only clearContentCache() changes it (tests). */
let generation = 0;

/**
 * Forgets every cached version and, by moving to new Cache API keys, every edge-cached object
 * (tests that change the bucket mid-run; workerd has no caches.delete()).
 */
export function clearContentCache({ keepEdge = false } = {}) {
  current = null;
  versions.clear();
  if (!keepEdge) generation += 1;
}

/**
 * Cache API key of a bucket object. Dev and staging share the workers.dev zone, so the key names the
 * environment's host; ".invalid" can never be requested by a browser.
 */
export function cacheUrl(env: ContentEnv, key: string): string {
  return `https://content.invalid/${encodeURIComponent(new URL(env.BETTER_AUTH_URL).host)}/${generation}/${key}`;
}

async function openCache(): Promise<Cache | null> {
  try {
    return typeof caches === 'undefined' ? null : await caches.open(CONTENT_CACHE);
  } catch {
    return null;
  }
}

/**
 * An object's text, or null when it does not exist. Throws ContentUnavailableError when R2 fails.
 * `fresh` skips the cached copy (and replaces it).
 */
async function readObject(env: ContentEnv, key: string, cacheControl: string, fresh = false): Promise<string | null> {
  const cache = await openCache();
  const url = cacheUrl(env, key);
  const hit = fresh ? undefined : await cache?.match(url).catch(() => undefined);
  if (hit) return hit.text();
  let text: string;
  try {
    const object = await env.CONTENT.get(key);
    if (!object) return null;
    text = await object.text();
  } catch (e) {
    throw new ContentUnavailableError(`reading ${key} from the content bucket failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  await cache
    ?.put(url, new Response(text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': cacheControl } }))
    .catch(() => undefined);
  return text;
}

/** An object under public/ (what the browser may download), or null. Never a keyed/ object. */
export function readPublicObject(env: ContentEnv, key: string): Promise<string | null> {
  if (!key.startsWith('public/')) throw new Error(`${key} is not a public object`);
  return readObject(env, key, IMMUTABLE_CACHE);
}

function parse<T>(key: string, text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ContentUnavailableError(`${key} in the content bucket is not JSON`);
  }
}

async function readPointer(env: ContentEnv, fresh: boolean): Promise<Pointer> {
  const text = await readObject(env, CURRENT_CATALOG_KEY, `max-age=${CURRENT_TTL_MS / 1000}`, fresh);
  if (text === null) {
    throw new ContentUnavailableError(`the content bucket has no ${CURRENT_CATALOG_KEY}: seed it (ADMIN.md, "Content bucket")`);
  }
  const pointer = parseCurrentCatalog(parse<unknown>(CURRENT_CATALOG_KEY, text));
  if (!pointer) throw new ContentUnavailableError(`${CURRENT_CATALOG_KEY} names no valid catalog version`);
  return { version: pointer.version, released: new Set(pointer.released) };
}

/** This isolate's copy of the pointer, re-read after CURRENT_TTL_MS, or now when `fresh`. */
function livePointer(env: ContentEnv, nowMs: number, fresh = false): Promise<Pointer> {
  if (fresh || !current || nowMs - current.at >= CURRENT_TTL_MS) {
    const pointer = readPointer(env, fresh);
    const entry = { at: nowMs, pointer };
    current = entry;
    pointer.catch(() => {
      if (current === entry) current = null;
    });
  }
  return current.pointer;
}

/**
 * Whether `version` is a completed release. A version newer than this isolate's copy of the
 * pointer is checked against the bucket, so a device that just loaded a new release from another
 * isolate is not turned away.
 */
export async function isReleased(env: ContentEnv, version: number, nowMs: number = Date.now()): Promise<boolean> {
  const pointer = await livePointer(env, nowMs);
  if (pointer.released.has(version) || version <= pointer.version) return pointer.released.has(version);
  return (await livePointer(env, nowMs, true)).released.has(version);
}

async function loadVersion(env: ContentEnv, version: number): Promise<Content | null> {
  const key = catalogKey(version);
  const text = await readObject(env, key, IMMUTABLE_CACHE);
  if (text === null) return null;
  const catalog = parse<Catalog>(key, text);
  if (catalog.version !== version) throw new ContentUnavailableError(`${key} says version ${catalog.version}`);
  const paths = [...new Set(catalogPackPaths(catalog))];
  const packs = await Promise.all(
    paths.map(async (path) => {
      const packKey = keyedPackKey(path);
      const body = await readObject(env, packKey, IMMUTABLE_CACHE);
      if (body === null) throw new ContentUnavailableError(`${key} names ${path}, but ${packKey} is missing`);
      return [path, parse<KeyedPack>(packKey, body)] as const;
    }),
  );
  return new Content(catalog, new Map(packs));
}

/**
 * Catalog version `version` with its packs, or null when the bucket has no such version. It does
 * not check that the version was released: requests go through requestedContent().
 */
export function contentAt(env: ContentEnv, version: number): Promise<Content | null> {
  let loading = versions.get(version);
  if (!loading) {
    loading = loadVersion(env, version);
    // A failed load is retried by the next request; a version that does not exist is not cached
    // either, so one published later is found.
    loading.then((c) => c === null && versions.delete(version), () => versions.delete(version));
    versions.set(version, loading);
    while (versions.size > MAX_VERSIONS) versions.delete(versions.keys().next().value!);
  }
  return loading;
}

/** The live catalog version with its packs. Throws ContentUnavailableError when there is none. */
export async function currentContent(env: ContentEnv, nowMs: number = Date.now()): Promise<Content> {
  const { version } = await livePointer(env, nowMs);
  const content = await contentAt(env, version);
  if (!content) throw new ContentUnavailableError(`${CURRENT_CATALOG_KEY} names version ${version}, but ${catalogKey(version)} is missing`);
  return content;
}

/**
 * The content a request was played on: `catalogVersion` when it names one (a number, or digits in
 * a query string), the pre-R2 catalog when absent (legacy clients). null when it names a version that is not
 * a positive integer, not a completed release or not in the bucket.
 */
export async function requestedContent(env: ContentEnv, catalogVersion: unknown): Promise<Content | null> {
  if (catalogVersion === undefined) {
    const live = await currentContent(env);
    if (live.version === LEGACY_CATALOG_VERSION || !(await isReleased(env, LEGACY_CATALOG_VERSION))) return live;
    return (await contentAt(env, LEGACY_CATALOG_VERSION)) ?? live;
  }
  const version = typeof catalogVersion === 'string' && /^\d{1,9}$/.test(catalogVersion) ? Number(catalogVersion) : catalogVersion;
  return isCatalogVersion(version) && (await isReleased(env, version)) ? contentAt(env, version) : null;
}
