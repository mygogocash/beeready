/**
 * Cached private R2 loader for the Wave 2 ครูผู้ช่วย live question bank & flashcards.
 *
 * Reads server-only JSON shards from `env.KRU_CONTENT_R2`, validates them at runtime, caches them
 * in-memory per isolate, and fails safely to bundled content if the bucket is absent, a key is
 * missing (404), JSON parsing fails, or a payload fails schema validation.
 */
import {
  KRU_CATALOG,
  KRU_LESSON_SLUG_RE,
  KRU_R2_FLASHCARDS_KEY,
  KRU_R2_MANIFEST_KEY,
  KRU_R2_PREFIX,
  KRU_TRACK_SLUG_RE,
  type KeyedQuestion,
  type KruCatalog,
  type KruFlashcard,
  type KruLessonInfo,
  type KruPartId,
  type KruR2FlashcardsFile,
  type KruR2LessonFile,
  type KruR2Manifest,
  type KruR2TrackShard,
  type KruR2TrackSummary,
  type KruSetInfo,
  type LessonDoc,
  isKruMajorId,
  isKruR2LessonFile,
  isKruR2Manifest,
  isKruR2TrackShard,
  isValidKruR2Prefix,
  kruFlashcardsKey,
  kruLessonKey,
  kruTrackKey,
} from '@beeready/shared';

import type { Env } from '../env';
import { bundledSetQuestionIds, kruQuestions, lessonContent, partOfSubject, setContent } from './content';
import { getSettingsGen, withSetting } from './settings';

const MANIFEST_TTL_MS = 30_000;
const MANIFEST_ERR_TTL_MS = 5_000;
const TRACK_TTL_MS = 60_000;
const MAX_TRACK_CACHE = 28;
const LESSON_TTL_MS = 60_000;
const MAX_LESSON_CACHE = 32;
const FLASHCARDS_TTL_MS = 60_000;
const MAX_QUESTION_INDEX = 5_000;
const MAX_R2_JSON_BYTES = 4 * 1024 * 1024;
const FIND_BATCH_SIZE = 6;
const DAILY_WAVE_SIZE = 3;

interface TimedEntry<T> {
  value: T;
  expiresAt: number;
  prefix?: string;
}

interface CachedTrackEntry {
  shard: KruR2TrackShard;
  byId: Map<string, KeyedQuestion>;
  prefix: string;
  expiresAt: number;
}

let cacheGen = 0;
let edgeCacheEpoch = 0;
let manifestCache: TimedEntry<KruR2Manifest | null> | null = null;
let flashcardsCache: TimedEntry<KruR2FlashcardsFile | null> | null = null;
let catalogMemo: { manifest: KruR2Manifest | null; settingsGen: number; value: ResolvedKruCatalog } | null = null;
// Cache resolved plain values only: never share in-flight R2 promises across Workers request I/O contexts.
const trackCache = new Map<string, CachedTrackEntry>();
const lessonCache = new Map<string, TimedEntry<KruR2LessonFile>>();
const questionTrackIndex = new Map<string, string>();

export interface ResolvedKruCatalog {
  catalog: KruCatalog;
  source: 'r2' | 'bundled';
  version?: string;
  updatedAt?: string;
  totalQuestions?: number;
  flashcardCount?: number;
  lessonCount?: number;
  tracks?: KruR2TrackSummary[];
}

export interface ResolvedLessonContent {
  info: KruLessonInfo;
  doc: LessonDoc;
  source: 'r2' | 'bundled';
}

export interface ResolvedSetContent {
  info: KruSetInfo;
  questions: KeyedQuestion[];
  source: 'r2' | 'bundled';
}

export interface FlashcardFilter {
  part?: KruPartId;
  allowedParts?: ReadonlySet<string>;
  subjectId?: string;
  topicId?: string;
  categoryId?: string;
  majorId?: string;
  limit?: number;
  offset?: number;
}

export interface ResolvedFlashcards {
  source: 'r2' | 'bundled';
  version?: string;
  updatedAt?: string;
  total: number;
  cards: KruFlashcard[];
}

export interface QuestionLookupHint {
  id: string;
  partId?: KruPartId;
  subjectId?: string;
}

/** Clears all isolate-local R2 caches (used in tests and after bucket updates). */
export function resetKruR2Cache(): void {
  cacheGen++;
  edgeCacheEpoch++;
  manifestCache = null;
  flashcardsCache = null;
  catalogMemo = null;
  trackCache.clear();
  lessonCache.clear();
  questionTrackIndex.clear();
}

function logWarn(event: string, detail: Record<string, unknown>): void {
  console.warn(JSON.stringify({ level: 'warn', event, ...detail }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFlashcard(value: unknown): value is KruFlashcard {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.id)) return false;
  if (!isNonEmptyString(value.subjectId)) return false;
  if (value.topicId !== undefined && typeof value.topicId !== 'string') return false;
  if (value.majorId !== undefined && !isKruMajorId(value.majorId)) return false;
  if (!isNonEmptyString(value.front)) return false;
  if (!isNonEmptyString(value.back)) return false;
  if (value.refRule !== undefined && typeof value.refRule !== 'string') return false;
  if (value.trapNote !== undefined && typeof value.trapNote !== 'string') return false;
  if (
    value.difficulty !== undefined &&
    !(typeof value.difficulty === 'number' && Number.isInteger(value.difficulty) && value.difficulty >= 1 && value.difficulty <= 5)
  ) {
    return false;
  }
  if (value.tags !== undefined && !(Array.isArray(value.tags) && value.tags.every((t) => typeof t === 'string'))) return false;
  return true;
}

function isKruR2FlashcardsFile(value: unknown): value is KruR2FlashcardsFile {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.version)) return false;
  if (!isNonEmptyString(value.updatedAt)) return false;
  if (value.source !== undefined && typeof value.source !== 'string') return false;
  if (!Array.isArray(value.cards) || !value.cards.every(isFlashcard)) return false;
  return true;
}

function manifestPrefix(manifest?: KruR2Manifest | null): string {
  const p = manifest?.releasePrefix;
  return p && isValidKruR2Prefix(p) ? p : KRU_R2_PREFIX;
}

function activeManifest(now: number): KruR2Manifest | null {
  return manifestCache && manifestCache.expiresAt > now ? manifestCache.value : null;
}

function safeTrackKey(track: KruR2TrackSummary, prefix: string = KRU_R2_PREFIX): string | null {
  if (!KRU_TRACK_SLUG_RE.test(track.id) || !isValidKruR2Prefix(prefix)) return null;
  const expected = kruTrackKey(track.id, prefix);
  if (track.key) {
    return track.key === expected ? track.key : null;
  }
  return expected;
}

function rememberTrackQuestions(shard: KruR2TrackShard): void {
  for (const q of shard.questions) {
    if (questionTrackIndex.has(q.id)) questionTrackIndex.delete(q.id);
    else if (questionTrackIndex.size >= MAX_QUESTION_INDEX) {
      const oldest = questionTrackIndex.keys().next().value;
      if (oldest !== undefined) questionTrackIndex.delete(oldest);
    }
    questionTrackIndex.set(q.id, shard.trackId);
  }
}

function touchTrackEntry(trackId: string, prefix: string, now: number, refreshLru = true): CachedTrackEntry | null {
  const hit = trackCache.get(trackId);
  if (!hit) return null;
  if (hit.expiresAt <= now || hit.prefix !== prefix) {
    trackCache.delete(trackId);
    return null;
  }
  if (refreshLru) {
    trackCache.delete(trackId);
    trackCache.set(trackId, hit);
  }
  return hit;
}

function setTrackCache(trackId: string, prefix: string, shard: KruR2TrackShard, now: number): void {
  trackCache.delete(trackId);
  while (trackCache.size >= MAX_TRACK_CACHE) {
    const oldest = trackCache.keys().next().value;
    if (oldest === undefined) break;
    trackCache.delete(oldest);
  }
  const byId = new Map<string, KeyedQuestion>();
  for (const q of shard.questions) byId.set(q.id, q);
  trackCache.set(trackId, { shard, byId, prefix, expiresAt: now + TRACK_TTL_MS });
  rememberTrackQuestions(shard);
}

function edgeCache(): Cache | null {
  try {
    return typeof caches !== 'undefined' && caches.default ? caches.default : null;
  } catch {
    return null;
  }
}

function versionCacheKey(version: string, key: string): Request {
  return new Request(`https://kru-r2-cache.internal/${edgeCacheEpoch}/${encodeURIComponent(version)}/${encodeURIComponent(key)}`);
}

function activeManifestVersion(now: number): string | undefined {
  const m = activeManifest(now);
  return m?.version ? `${manifestPrefix(m)}:${m.version}:${m.updatedAt}` : undefined;
}

async function readJsonKey(
  bucket: R2Bucket,
  key: string,
  cacheVersion?: string,
): Promise<{ found: false } | { found: true; data: unknown; rawText?: string; fromEdge?: boolean } | { found: 'error' }> {
  const cache = cacheVersion ? edgeCache() : null;
  const cacheReq = cache && cacheVersion ? versionCacheKey(cacheVersion, key) : null;
  if (cache && cacheReq) {
    try {
      const hit = await cache.match(cacheReq);
      if (hit) {
        const text = await hit.text();
        return { found: true, data: JSON.parse(text) as unknown, fromEdge: true };
      }
    } catch {
      // Cache read/parse failure falls through cleanly to R2.
    }
  }
  try {
    const obj = await bucket.get(key);
    if (!obj) return { found: false };
    if (obj.size > MAX_R2_JSON_BYTES) {
      logWarn('kru_r2_object_too_large', { key, size: obj.size });
      await obj.body?.cancel?.().catch(() => {});
      return { found: 'error' };
    }
    const text = await obj.text();
    try {
      return { found: true, data: JSON.parse(text) as unknown, rawText: text };
    } catch (err) {
      logWarn('kru_r2_invalid_json', { key, error: err instanceof Error ? err.message : String(err) });
      return { found: 'error' };
    }
  } catch (err) {
    logWarn('kru_r2_read_failed', { key, error: err instanceof Error ? err.message : String(err) });
    return { found: 'error' };
  }
}

async function writeEdgeCache(cacheVersion: string | undefined, key: string, rawText: string | undefined): Promise<void> {
  if (!cacheVersion || !rawText) return;
  const cache = edgeCache();
  if (!cache) return;
  try {
    await cache.put(
      versionCacheKey(cacheVersion, key),
      new Response(rawText, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' } }),
    );
  } catch {
    // Non-fatal cache write error.
  }
}

/** Loads and caches the R2 manifest (30 s TTL). Returns null when missing or invalid. */
export async function loadKruR2Manifest(env: Env, now = Date.now()): Promise<KruR2Manifest | null> {
  const bucket = env.KRU_CONTENT_R2;
  if (!bucket) return null;
  if (manifestCache && manifestCache.expiresAt > now) return manifestCache.value;

  const gen = cacheGen;
  const res = await readJsonKey(bucket, KRU_R2_MANIFEST_KEY);
  if (res.found === false) {
    if (gen === cacheGen) manifestCache = { value: null, expiresAt: now + MANIFEST_TTL_MS };
    return null;
  }
  if (res.found === 'error') {
    if (gen === cacheGen) manifestCache = { value: null, expiresAt: now + MANIFEST_ERR_TTL_MS };
    return null;
  }
  if (!isKruR2Manifest(res.data)) {
    logWarn('kru_r2_invalid_manifest', { key: KRU_R2_MANIFEST_KEY });
    if (gen === cacheGen) manifestCache = { value: null, expiresAt: now + MANIFEST_ERR_TTL_MS };
    return null;
  }
  if (gen === cacheGen) {
    const prev = manifestCache?.value;
    if (
      prev &&
      (manifestPrefix(prev) !== manifestPrefix(res.data) ||
        prev.version !== res.data.version ||
        prev.updatedAt !== res.data.updatedAt)
    ) {
      edgeCacheEpoch++;
      trackCache.clear();
      lessonCache.clear();
      flashcardsCache = null;
      questionTrackIndex.clear();
    }
    manifestCache = { value: res.data, expiresAt: now + MANIFEST_TTL_MS };
  }
  return res.data;
}

/** Loads and caches one R2 track shard (LRU max 28 entries, 60 s TTL). Returns null when missing or invalid. */
export async function loadKruR2Track(
  env: Env,
  trackId: string,
  trackSummary?: KruR2TrackSummary,
  now = Date.now(),
  opts?: { cache?: boolean; prefix?: string },
): Promise<KruR2TrackShard | null> {
  const bucket = env.KRU_CONTENT_R2;
  if (!bucket) return null;
  if (!KRU_TRACK_SLUG_RE.test(trackId)) return null;

  const prefix = opts?.prefix && isValidKruR2Prefix(opts.prefix) ? opts.prefix : manifestPrefix(activeManifest(now));
  const useCache = opts?.cache !== false;
  const cached = touchTrackEntry(trackId, prefix, now, useCache);
  if (cached) return cached.shard;

  const key = trackSummary ? safeTrackKey(trackSummary, prefix) : kruTrackKey(trackId, prefix);
  if (!key) return null;

  const gen = cacheGen;
  const cacheVersion = useCache ? activeManifestVersion(now) : undefined;
  const res = await readJsonKey(bucket, key, cacheVersion);
  if (res.found !== true) return null;
  if (!isKruR2TrackShard(res.data)) {
    logWarn('kru_r2_invalid_track', { trackId, key });
    return null;
  }
  if (useCache && gen === cacheGen) {
    setTrackCache(trackId, prefix, res.data, now);
    if (!res.fromEdge) await writeEdgeCache(cacheVersion, key, res.rawText);
  }
  return res.data;
}

function touchLessonCache(lessonId: string, prefix: string, now: number): KruR2LessonFile | null {
  const hit = lessonCache.get(lessonId);
  if (!hit) return null;
  if (hit.expiresAt <= now || hit.prefix !== prefix) {
    lessonCache.delete(lessonId);
    return null;
  }
  lessonCache.delete(lessonId);
  lessonCache.set(lessonId, hit);
  return hit.value;
}

function setLessonCache(lessonId: string, prefix: string, file: KruR2LessonFile, now: number): void {
  lessonCache.delete(lessonId);
  while (lessonCache.size >= MAX_LESSON_CACHE) {
    const oldest = lessonCache.keys().next().value;
    if (oldest === undefined) break;
    lessonCache.delete(oldest);
  }
  lessonCache.set(lessonId, { value: file, prefix, expiresAt: now + LESSON_TTL_MS });
}

/** Loads and caches one R2 structured lesson JSON (LRU max 32 entries, 60 s TTL). */
export async function loadKruR2Lesson(
  env: Env,
  lessonId: string,
  now = Date.now(),
  prefixOverride?: string,
): Promise<KruR2LessonFile | null> {
  const bucket = env.KRU_CONTENT_R2;
  if (!bucket) return null;
  if (!KRU_LESSON_SLUG_RE.test(lessonId)) return null;

  const prefix = prefixOverride && isValidKruR2Prefix(prefixOverride) ? prefixOverride : manifestPrefix(activeManifest(now));
  const cached = touchLessonCache(lessonId, prefix, now);
  if (cached) return cached;

  const key = kruLessonKey(lessonId, prefix);
  const gen = cacheGen;
  const cacheVersion = activeManifestVersion(now);
  const res = await readJsonKey(bucket, key, cacheVersion);
  if (res.found !== true) return null;
  if (!isKruR2LessonFile(res.data) || res.data.lessonId !== lessonId) {
    logWarn('kru_r2_invalid_lesson', { lessonId, key });
    return null;
  }
  if (gen === cacheGen) {
    setLessonCache(lessonId, prefix, res.data, now);
    if (!res.fromEdge) await writeEdgeCache(cacheVersion, key, res.rawText);
  }
  return res.data;
}

/** Resolves a lesson's metadata and structured LessonDoc (R2 first, bundled fallback). */
export async function resolveLessonContent(env: Env, lessonId: string): Promise<ResolvedLessonContent | undefined> {
  const manifest = await loadKruR2Manifest(env);
  const r2Info = manifest?.lessons?.find((l) => l.id === lessonId && l.ready);
  if (r2Info) {
    const file = await loadKruR2Lesson(env, lessonId, Date.now(), manifestPrefix(manifest));
    if (file) {
      return { info: r2Info, doc: file.doc, source: 'r2' };
    }
  }
  const bundled = lessonContent(lessonId);
  return bundled ? { ...bundled, source: 'bundled' } : undefined;
}

/** Loads and caches the R2 flashcards file (60 s TTL). Returns null when missing or invalid. */
export async function loadKruR2Flashcards(
  env: Env,
  now = Date.now(),
  prefixOverride?: string,
): Promise<KruR2FlashcardsFile | null> {
  const bucket = env.KRU_CONTENT_R2;
  if (!bucket) return null;
  const prefix = prefixOverride && isValidKruR2Prefix(prefixOverride) ? prefixOverride : manifestPrefix(activeManifest(now));
  if (flashcardsCache && flashcardsCache.expiresAt > now && flashcardsCache.prefix === prefix) {
    return flashcardsCache.value;
  }

  const key = prefix === KRU_R2_PREFIX ? KRU_R2_FLASHCARDS_KEY : kruFlashcardsKey(prefix);
  const gen = cacheGen;
  const cacheVersion = activeManifestVersion(now);
  const res = await readJsonKey(bucket, key, cacheVersion);
  if (res.found === false) {
    if (gen === cacheGen) flashcardsCache = { value: null, prefix, expiresAt: now + FLASHCARDS_TTL_MS };
    return null;
  }
  if (res.found === 'error') {
    if (gen === cacheGen) flashcardsCache = { value: null, prefix, expiresAt: now + MANIFEST_ERR_TTL_MS };
    return null;
  }
  if (!isKruR2FlashcardsFile(res.data)) {
    logWarn('kru_r2_invalid_flashcards', { key });
    if (gen === cacheGen) flashcardsCache = { value: null, prefix, expiresAt: now + MANIFEST_ERR_TTL_MS };
    return null;
  }
  if (gen === cacheGen) {
    flashcardsCache = { value: res.data, prefix, expiresAt: now + FLASHCARDS_TTL_MS };
    if (!res.fromEdge) await writeEdgeCache(cacheVersion, key, res.rawText);
  }
  return res.data;
}

/** Resolves the active catalog: bundled sets & lessons merged with R2 manifest (memoized by manifestRef + settingsGen). */
export async function resolveKruCatalog(env: Env): Promise<ResolvedKruCatalog> {
  const manifest = await loadKruR2Manifest(env);
  const sGen = getSettingsGen();
  if (catalogMemo && catalogMemo.manifest === manifest && catalogMemo.settingsGen === sGen) {
    return catalogMemo.value;
  }
  if (!manifest) {
    const value: ResolvedKruCatalog = {
      catalog: {
        ...KRU_CATALOG,
        sets: KRU_CATALOG.sets.map(withSetting),
      },
      source: 'bundled',
    };
    catalogMemo = { manifest: null, settingsGen: sGen, value };
    return value;
  }

  const mergedSets = new Map<string, KruSetInfo>();
  for (const s of KRU_CATALOG.sets) mergedSets.set(s.id, withSetting(s));
  for (const s of manifest.sets) mergedSets.set(s.id, withSetting(s));

  const mergedLessons = new Map<string, KruLessonInfo>();
  for (const l of KRU_CATALOG.lessons) mergedLessons.set(l.id, l);
  for (const l of manifest.lessons ?? []) mergedLessons.set(l.id, l);

  const sets = [...mergedSets.values()];
  const lessons = [...mergedLessons.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const parts = KRU_CATALOG.parts.map((p) => ({
    ...p,
    contentReady: p.contentReady || sets.some((s) => s.partId === p.id) || lessons.some((l) => l.partId === p.id && l.ready),
  }));

  const lessonCount = manifest.lessonCount ?? manifest.lessons?.length;

  const value: ResolvedKruCatalog = {
    catalog: {
      ...KRU_CATALOG,
      parts,
      lessons,
      sets,
    },
    source: 'r2',
    version: manifest.version,
    updatedAt: manifest.updatedAt,
    totalQuestions: manifest.totalQuestions,
    flashcardCount: manifest.flashcardCount,
    ...(lessonCount !== undefined ? { lessonCount } : {}),
    tracks: manifest.tracks,
  };
  catalogMemo = { manifest, settingsGen: sGen, value };
  return value;
}

/** Lists all sets from R2 manifest + bundled catalog, deduplicated by id. */
export async function listKruSets(
  env: Env,
  filter?: { partId?: KruPartId; subjectId?: string; majorId?: string },
  resolvedIn?: ResolvedKruCatalog,
): Promise<{ sets: KruSetInfo[]; source: 'r2' | 'bundled'; version?: string; updatedAt?: string }> {
  const resolved = resolvedIn ?? (await resolveKruCatalog(env));
  const sets = resolved.catalog.sets.filter((s) => {
    if (filter?.partId && s.partId !== filter.partId) return false;
    if (filter?.subjectId && s.subjectId !== filter.subjectId) return false;
    if (filter?.majorId && s.majorId !== filter.majorId) return false;
    return true;
  });
  return {
    sets,
    source: resolved.source,
    ...(resolved.version ? { version: resolved.version } : {}),
    ...(resolved.updatedAt ? { updatedAt: resolved.updatedAt } : {}),
  };
}

/** Finds a set's metadata by id, checking R2 manifest first (via merged catalog) then bundled. */
export async function resolveSetInfo(env: Env, setId: string, resolvedIn?: ResolvedKruCatalog): Promise<KruSetInfo | undefined> {
  const resolved = resolvedIn ?? (await resolveKruCatalog(env));
  const found = resolved.catalog.sets.find((s) => s.id === setId);
  return found ? withSetting(found) : undefined;
}

export function selectQuestionsForSet(
  set: KruSetInfo,
  pools: KeyedQuestion[][],
): KeyedQuestion[] {
  const count = Math.max(0, set.questionCount);
  if (count === 0) return [];

  if (set.kind === 'full') {
    // A full set with no track of its own is drawn from the subject pools. Each numbered set starts
    // at its own place in every pool (it used to start at the first question every time, so sets
    // 2, 3, 4 ... were the same exam), and a question whose wording was already picked is skipped
    // (the same stem with its choices shuffled is the same question).
    const per = Math.max(1, Math.ceil(count / Math.max(1, pools.length)));
    const rotated = pools.map((pool) => {
      if (pool.length === 0) return pool;
      const start = (Math.max(0, set.number - 1) * per) % pool.length;
      return [...pool.slice(start), ...pool.slice(0, start)];
    });
    const seen = new Set<string>();
    const seenPrompts = new Set<string>();
    const picked: KeyedQuestion[] = [];
    let round = 0;
    const longest = Math.max(0, ...rotated.map((p) => p.length));
    while (picked.length < count && round < longest) {
      for (const pool of rotated) {
        const q = pool[round];
        if (!q || seen.has(q.id)) continue;
        const wording = q.prompt.replace(/\s+/g, ' ').trim();
        if (seenPrompts.has(wording)) continue;
        seen.add(q.id);
        seenPrompts.add(wording);
        picked.push(q);
        if (picked.length >= count) break;
      }
      round += 1;
    }
    return picked;
  }

  const all = pools.flat();
  const dedup = new Map<string, KeyedQuestion>();
  for (const q of all) if (!dedup.has(q.id)) dedup.set(q.id, q);
  let candidates = [...dedup.values()];

  if (set.topicIds.length > 0) {
    const topicSet = new Set(set.topicIds);
    const byTopic = candidates.filter((q) => topicSet.has(q.topicId));
    if (byTopic.length > 0) {
      candidates = byTopic;
    }
  }

  if (candidates.length <= count) return candidates;
  const start = Math.max(0, set.number - 1) * count;
  if (start + count <= candidates.length) return candidates.slice(start, start + count);
  const wrappedStart = start % candidates.length;
  if (wrappedStart + count <= candidates.length) return candidates.slice(wrappedStart, wrappedStart + count);
  return candidates.slice(0, count);
}

function matchingTracksForSet(manifest: KruR2Manifest, set: KruSetInfo): KruR2TrackSummary[] {
  // A set with no track of its own draws from the shared pools only. A track that is another set's
  // own track (setTracks) belongs to that set, so adding new sets never changes an older set's questions.
  const owned = new Set(Object.values(manifest.setTracks ?? {}));
  const live = { ...manifest, tracks: manifest.tracks.filter((t) => !t.retired && !owned.has(t.id)) };
  return matchingTracksIn(live, set);
}

function matchingTracksIn(manifest: KruR2Manifest, set: KruSetInfo): KruR2TrackSummary[] {
  if (set.kind === 'full') {
    return manifest.tracks.filter((t) => t.partId === set.partId);
  }
  if (set.majorId) {
    const exact = manifest.tracks.filter(
      (t) => t.partId === set.partId && t.majorId === set.majorId && (!set.subjectId || t.subjectId === set.subjectId),
    );
    if (exact.length > 0) return exact;
    return manifest.tracks.filter((t) => t.majorId === set.majorId);
  }
  const exact = manifest.tracks.filter(
    (t) => t.partId === set.partId && (!set.subjectId || t.subjectId === set.subjectId) && !t.majorId,
  );
  if (exact.length > 0) return exact;
  return manifest.tracks.filter((t) => t.partId === set.partId && (!set.subjectId || t.subjectId === set.subjectId));
}

function bundledQuestionsOf(ids: string[]): KeyedQuestion[] {
  const out: KeyedQuestion[] = [];
  for (const id of ids) {
    const q = kruQuestions.get(id);
    if (q) out.push(q);
  }
  return out;
}

/**
 * Resolves a practice set's metadata and full keyed questions asynchronously.
 * Checks R2 manifest & track shards first, falling back seamlessly to bundled content.
 */
/**
 * The own track of a retired full set id (a-full-N from the team pack: track a-v3-sNNN), taken from
 * the manifest's `setTracks` when it still lists the id, else from the pack's naming.
 */
export function retiredFullSet(manifest: KruR2Manifest, setId: string): { info: KruSetInfo; track: KruR2TrackSummary } | null {
  const m = /^a-full-(\d{1,3})$/.exec(setId);
  if (!m) return null;
  const number = Number(m[1]);
  if (number < 2 || number > 101) return null;
  const trackId = manifest.setTracks?.[setId] ?? `a-v3-s${String(number).padStart(3, '0')}`;
  const track = manifest.tracks.find((t) => t.id === trackId);
  if (!track) return null;
  const info: KruSetInfo = {
    id: setId,
    partId: 'a',
    kind: 'full',
    number,
    title: `สอบชุดเต็ม ภาค ก. ชุดที่ ${number}`,
    questionCount: track.questionCount ?? 0,
    topicIds: [],
  } as KruSetInfo;
  return { info, track };
}

export async function resolveSetContent(env: Env, setId: string): Promise<ResolvedSetContent | undefined> {
  const manifest = await loadKruR2Manifest(env);
  const r2Set = manifest?.sets.find((s) => s.id === setId);
  const bundled = setContent(setId);

  // A set with its own track: the track holds exactly its questions, in order.
  const ownTrackId = manifest && r2Set ? manifest.setTracks?.[setId] : undefined;
  if (manifest && r2Set && ownTrackId) {
    const summary = manifest.tracks.find((t) => t.id === ownTrackId);
    const shard = summary ? await loadKruR2Track(env, summary.id, summary, Date.now(), { prefix: manifestPrefix(manifest) }) : null;
    if (shard) {
      // A full set, a lesson set, or a subject set with a track of its own subject is the whole
      // track; a subject set cut from a full set's track is that track's subject part.
      const whole = r2Set.kind !== 'subject' || !r2Set.subjectId || summary?.subjectId === r2Set.subjectId;
      const questions = whole ? shard.questions : shard.questions.filter((q) => q.subjectId === r2Set.subjectId);
      if (questions.length > 0) {
        return { info: withSetting({ ...r2Set, questionCount: questions.length }), questions, source: 'r2' };
      }
    }
  }

  if (manifest && r2Set && !ownTrackId) {
    const tracks = matchingTracksForSet(manifest, r2Set);
    const prefix = manifestPrefix(manifest);
    const loadedShards = (
      await Promise.all(tracks.map((t) => loadKruR2Track(env, t.id, t, Date.now(), { prefix })))
    ).filter((s): s is KruR2TrackShard => s !== null);

    if (loadedShards.length > 0) {
      // If this set id also exists in bundled sets.json, prefer exact bundled question IDs
      // hydrated with R2 versions when present (preserves deterministic membership across reloads).
      const bundledIds = bundledSetQuestionIds(setId);
      if (bundledIds && bundledIds.length === r2Set.questionCount) {
        const byId = new Map<string, KeyedQuestion>();
        for (const shard of loadedShards) for (const q of shard.questions) byId.set(q.id, q);
        const hydrated = bundledIds.map((id) => byId.get(id) ?? kruQuestions.get(id));
        if (hydrated.every((q): q is KeyedQuestion => q !== undefined)) {
          return { info: withSetting(r2Set), questions: hydrated, source: 'r2' };
        }
      }

      const selected = selectQuestionsForSet(
        r2Set,
        loadedShards.map((s) => s.questions),
      );
      if (selected.length > 0) {
        return {
          info: withSetting({ ...r2Set, questionCount: selected.length }),
          questions: selected,
          source: 'r2',
        };
      }
    }
  }

  if (bundled) {
    return {
      info: bundled.info,
      questions: bundledQuestionsOf(bundled.questionIds),
      source: 'bundled',
    };
  }

  // A full set taken off the list (the first team sets, a-full-2..101) still opens by its id, so old
  // bookmarks, "ทำต่อ" links and shared links do not dead-end. It is not in the lists (it is not in
  // manifest.sets); it is served from the track it always had, if the manifest still holds it.
  if (manifest && !r2Set) {
    const retired = retiredFullSet(manifest, setId);
    if (retired) {
      const shard = await loadKruR2Track(env, retired.track.id, retired.track, Date.now(), { prefix: manifestPrefix(manifest) });
      if (shard && shard.questions.length > 0) {
        return { info: withSetting({ ...retired.info, questionCount: shard.questions.length }), questions: shard.questions, source: 'r2' };
      }
    }
  }

  return undefined;
}

function findInCachedShards(id: string): KeyedQuestion | undefined {
  const now = Date.now();
  const prefix = manifestPrefix(activeManifest(now));
  const indexedTrackId = questionTrackIndex.get(id);
  if (indexedTrackId) {
    const entry = touchTrackEntry(indexedTrackId, prefix, now);
    const hit = entry?.byId.get(id);
    if (hit) return hit;
  }
  for (const [trackId, entry] of trackCache) {
    if (entry.expiresAt <= now || entry.prefix !== prefix) {
      trackCache.delete(trackId);
      continue;
    }
    const hit = entry.byId.get(id);
    if (hit) {
      questionTrackIndex.set(id, trackId);
      return hit;
    }
  }
  return undefined;
}

/**
 * Looks up multiple questions by ID across cached R2 shards, bundled content, and (when needed)
 * unloaded R2 manifest track shards filtered by optional partId/subjectId hints.
 *
 * When `opts.preferR2` is true, matching cold R2 track shards are checked before falling back to
 * bundled `kruQuestions` so live R2 overrides are never skipped on a cold isolate.
 */
export async function findKruQuestions(
  env: Env,
  hints: (string | QuestionLookupHint)[],
  opts?: { preferR2?: boolean },
): Promise<Map<string, KeyedQuestion>> {
  const out = new Map<string, KeyedQuestion>();
  const missingMap = new Map<string, QuestionLookupHint>();
  const preferR2 = opts?.preferR2 === true;

  for (const raw of hints) {
    const h: QuestionLookupHint = typeof raw === 'string' ? { id: raw } : raw;
    if (out.has(h.id) || missingMap.has(h.id)) continue;

    const cachedHit = findInCachedShards(h.id);
    if (cachedHit) {
      out.set(h.id, cachedHit);
      continue;
    }

    if (!preferR2) {
      const bundledHit = kruQuestions.get(h.id);
      if (bundledHit) {
        out.set(h.id, bundledHit);
        continue;
      }
    }

    missingMap.set(h.id, h);
  }

  if (missingMap.size === 0) return out;

  const missingIds = new Set(missingMap.keys());
  const manifest = await loadKruR2Manifest(env);
  if (manifest) {
    const prefix = manifestPrefix(manifest);
    const trackById = new Map(manifest.tracks.map((t) => [t.id, t]));
    const triedTracks = new Set<string>();
    const tryTrack = async (track: KruR2TrackSummary) => {
      if (triedTracks.has(track.id)) return;
      triedTracks.add(track.id);
      const shard = await loadKruR2Track(env, track.id, track, Date.now(), { prefix });
      if (!shard) return;
      const entry = trackCache.get(track.id);
      if (entry && entry.shard === shard) {
        for (const id of missingIds) {
          const hit = entry.byId.get(id);
          if (hit) {
            out.set(id, hit);
            missingIds.delete(id);
          }
        }
      } else {
        for (const q of shard.questions) {
          if (missingIds.has(q.id)) {
            out.set(q.id, q);
            missingIds.delete(q.id);
            if (missingIds.size === 0) break;
          }
        }
      }
    };

    // First try tracks already known from the question-to-track index.
    // The tracks load side by side (a revision list can touch dozens of them: one by one made the
    // mistakes page wait several seconds).
    const indexed = new Map<string, KruR2TrackSummary>();
    for (const id of missingIds) {
      const tid = questionTrackIndex.get(id);
      const track = tid ? trackById.get(tid) : undefined;
      if (track) indexed.set(track.id, track);
    }
    await Promise.all([...indexed.values()].map(tryTrack));

    const ownTracks = new Set(Object.values(manifest.setTracks ?? {}));

    // Questions of a set's own track carry the track id as a prefix ("<trackId>-q012").
    if (manifest.setTracks && missingIds.size > 0) {
      const byPrefix = new Map<string, KruR2TrackSummary>();
      for (const id of missingIds) {
        const track = manifest.tracks.find((t) => id.startsWith(`${t.id}-q`));
        if (track) byPrefix.set(track.id, track);
      }
      await Promise.all([...byPrefix.values()].map(tryTrack));
    }

    // Next try tracks matching partId/subjectId hints.
    if (missingIds.size > 0) {
      const candidateIds = new Set<string>();
      for (const id of missingIds) {
        const m = missingMap.get(id)!;
        for (const t of manifest.tracks) {
          if (ownTracks.has(t.id)) continue;
          if (m.subjectId && t.subjectId !== m.subjectId) continue;
          if (m.partId && t.partId !== m.partId) continue;
          candidateIds.add(t.id);
        }
      }
      const candidates = [...candidateIds]
        .map((tid) => trackById.get(tid))
        .filter((t): t is KruR2TrackSummary => !!t && !triedTracks.has(t.id));
      for (let i = 0; i < candidates.length && missingIds.size > 0; i += FIND_BATCH_SIZE) {
        await Promise.all(candidates.slice(i, i + FIND_BATCH_SIZE).map(tryTrack));
      }
    }

    // Last resort: scan remaining tracks without hints until all requested IDs are resolved.
    if (missingIds.size > 0) {
      let hasUnhinted = false;
      for (const id of missingIds) {
        const m = missingMap.get(id)!;
        if (!m.partId && !m.subjectId) {
          hasUnhinted = true;
          break;
        }
      }
      if (hasUnhinted) {
        const remaining = manifest.tracks.filter((t) => !triedTracks.has(t.id));
        for (let i = 0; i < remaining.length && missingIds.size > 0; i += FIND_BATCH_SIZE) {
          await Promise.all(remaining.slice(i, i + FIND_BATCH_SIZE).map(tryTrack));
        }
      }
    }
  }

  // Fallback to bundled questions for anything still unresolved when preferR2 deferred them.
  if (preferR2) {
    for (const id of missingIds) {
      const bundledHit = kruQuestions.get(id);
      if (bundledHit) out.set(id, bundledHit);
    }
  }

  return out;
}

/** Looks up a single question by ID across R2 shards and bundled content. */
export async function findKruQuestion(
  env: Env,
  questionId: string,
  hint?: { partId?: KruPartId; subjectId?: string },
): Promise<KeyedQuestion | undefined> {
  const map = await findKruQuestions(env, [{ id: questionId, ...hint }]);
  return map.get(questionId);
}

/** Builds a question lookup map for a list of IDs, falling back to bundled questions. */
export async function resolveQuestionBook(env: Env, questionIds: string[]): Promise<ReadonlyMap<string, KeyedQuestion>> {
  const found = await findKruQuestions(env, questionIds);
  if (found.size === questionIds.length) return found;
  const merged = new Map<string, KeyedQuestion>(kruQuestions);
  for (const [id, q] of found) merged.set(id, q);
  return merged;
}

/**
 * Loads candidate questions for the daily practice plan: bundled questions merged with R2 track
 * shards (prioritizing the learner's target major and weakest subjects in waves of 3).
 */
export async function loadDailyCandidateQuestions(
  env: Env,
  opts: { majorId?: string | null; subjectOrder: string[]; minCount: number; allowedParts?: ReadonlySet<string> },
): Promise<KeyedQuestion[]> {
  const byId = new Map<string, KeyedQuestion>();
  const manifest = await loadKruR2Manifest(env);
  const trackPartBySubject = new Map<string, KruPartId>();
  if (manifest && manifest.tracks.length > 0) {
    for (const t of manifest.tracks) trackPartBySubject.set(t.subjectId, t.partId);
    const rankOf = new Map(opts.subjectOrder.map((id, idx) => [id, idx]));
    const orderedTracks = manifest.tracks
      .filter((t) => !t.retired && (!opts.allowedParts || opts.allowedParts.has(t.partId)))
      .sort((a, b) => {
        const aMajor = opts.majorId && a.majorId === opts.majorId ? 0 : 1;
        const bMajor = opts.majorId && b.majorId === opts.majorId ? 0 : 1;
        if (aMajor !== bMajor) return aMajor - bMajor;
        const ra = rankOf.get(a.subjectId) ?? 999;
        const rb = rankOf.get(b.subjectId) ?? 999;
        return ra - rb || a.id.localeCompare(b.id);
      });
    const maxTracks = Math.min(orderedTracks.length, MAX_TRACK_CACHE);
    const prefix = manifestPrefix(manifest);
    for (let start = 0; start < maxTracks; start += DAILY_WAVE_SIZE) {
      const wave = orderedTracks.slice(start, Math.min(start + DAILY_WAVE_SIZE, maxTracks));
      const shards = await Promise.all(wave.map((t) => loadKruR2Track(env, t.id, t, Date.now(), { prefix })));
      for (const shard of shards) {
        if (!shard) continue;
        for (const q of shard.questions) {
          if (opts.allowedParts) {
            const qPart = partOfSubject(q.subjectId) ?? trackPartBySubject.get(q.subjectId) ?? shard.partId;
            if (!qPart || !opts.allowedParts.has(qPart)) continue;
          }
          byId.set(q.id, q);
        }
      }
      if (byId.size >= opts.minCount) break;
    }
  }
  for (const q of kruQuestions.values()) {
    if (opts.allowedParts) {
      const qPart = partOfSubject(q.subjectId) ?? trackPartBySubject.get(q.subjectId);
      if (!qPart || !opts.allowedParts.has(qPart)) continue;
    }
    if (!byId.has(q.id)) byId.set(q.id, q);
  }
  return [...byId.values()];
}

/** Loads and filters active-recall flashcards from R2 (empty list if R2 has no flashcards yet). */
export async function resolveFlashcards(env: Env, filter: FlashcardFilter = {}): Promise<ResolvedFlashcards> {
  const manifest = await loadKruR2Manifest(env);
  const file = await loadKruR2Flashcards(env, Date.now(), manifestPrefix(manifest));
  if (!file) {
    return {
      source: 'bundled',
      total: 0,
      cards: [],
    };
  }

  const trackPartBySubject = new Map<string, KruPartId>();
  if (filter.allowedParts || filter.part) {
    for (const t of manifest?.tracks ?? []) trackPartBySubject.set(t.subjectId, t.partId);
  }

  const matched = file.cards.filter((card) => {
    const cardPart = partOfSubject(card.subjectId) ?? trackPartBySubject.get(card.subjectId);
    if (filter.allowedParts && (!cardPart || !filter.allowedParts.has(cardPart))) return false;
    if (filter.part && cardPart !== filter.part) return false;
    if (filter.subjectId && card.subjectId !== filter.subjectId) return false;
    if (filter.topicId && card.topicId !== filter.topicId) return false;
    if (filter.majorId && card.majorId !== filter.majorId && !card.tags?.includes(filter.majorId)) return false;
    if (
      filter.categoryId &&
      card.topicId !== filter.categoryId &&
      card.subjectId !== filter.categoryId &&
      !card.tags?.includes(filter.categoryId)
    ) {
      return false;
    }
    return true;
  });

  const offset = Math.max(0, filter.offset ?? 0);
  const limit = Math.max(1, Math.min(200, filter.limit ?? 100));
  return {
    source: 'r2',
    version: file.version,
    updatedAt: file.updatedAt,
    total: matched.length,
    cards: matched.slice(offset, offset + limit),
  };
}
