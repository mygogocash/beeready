// Vocab hub (L, 2026-12-22): every English word in one place. The vocabulary lesson's words are inLesson.
// Words, Thai meanings and example sentences are our own (checked by hand); the free 100-word PDF is a subset.
import data from './vocab-hub.json';

export type VocabWord = { en: string; pos: string; th: string; inLesson: boolean; ex: string; exTh: string };
export const VOCAB_GROUPS = data as { id: string; title: string; words: VocabWord[] }[];
