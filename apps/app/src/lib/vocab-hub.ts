// Vocab hub (L, 2026-12-22): every English word in one place. The vocabulary lesson's words are inLesson.
// Words, Thai meanings and example sentences are our own (checked by hand); the free 100-word PDF is a subset.

export type VocabWord = { en: string; pos: string; th: string; inLesson: boolean; ex: string; exTh: string };
export type VocabGroup = { id: string; title: string; words: VocabWord[] };

let cachedGroups: VocabGroup[] | null = null;
let cachedPromise: Promise<VocabGroup[]> | null = null;

/** Synchronously returns cached vocab groups once loaded, or null before the first load completes. */
export function getCachedVocabGroups(): VocabGroup[] | null {
  return cachedGroups;
}

/** Lazily loads vocab-hub.json once and caches both the in-flight promise and parsed groups. */
export function loadVocabGroups(): Promise<VocabGroup[]> {
  if (cachedGroups) return Promise.resolve(cachedGroups);
  if (cachedPromise) return cachedPromise;
  cachedPromise = import('./vocab-hub.json')
    .then((mod) => {
      const raw = (mod as { default?: unknown }).default ?? mod;
      const groups = (Array.isArray(raw) ? raw : []) as VocabGroup[];
      cachedGroups = groups;
      return groups;
    })
    .catch((err) => {
      cachedPromise = null;
      throw err;
    });
  return cachedPromise;
}

