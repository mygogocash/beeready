import { type ReactNode, useCallback, useEffect, useState } from 'react';

export interface StudyCard {
  id: string;
  /** Subject or word group, on the honey tag. */
  tag: string;
  front: string;
  /** English word cards: part of speech under the word. */
  pos?: string;
  back: string;
  /** Under the answer: example sentence, law reference, trap note. */
  extra?: ReactNode;
}

/** Cards in one round: the learner picks, 10 to 50. */
export const ROUND_SIZES = ['10', '20', '30', '40', '50'] as const;
export type RoundSize = (typeof ROUND_SIZES)[number];

/** 10 to 50. Fewer cards than the round: the last step is all of them ("29"). */
export function roundSteps(total: number) {
  const steps = ROUND_SIZES.filter((s) => Number(s) < total || (Number(s) === 50 && total >= 50)).map((s) => ({ s, n: Number(s) }));
  if (total < 50) steps.push({ s: ROUND_SIZES.find((s) => Number(s) >= total) ?? '50', n: total });
  return steps;
}

const SIZE_KEY = 'kru-round-size-v1';
const SEEN_KEY = 'kru-cards-seen-v1';

function load<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode: the choice lasts for this visit only.
  }
}

/** The last picked size, kept on this device. Loaded after mount, so the static page matches. */
export function useRoundSize() {
  const [size, setSize] = useState<RoundSize>('10');
  useEffect(() => {
    const last = load<RoundSize>(SIZE_KEY, '10');
    if (ROUND_SIZES.includes(last)) setSize(last);
  }, []);
  const pick = useCallback((next: RoundSize) => {
    setSize(next);
    save(SIZE_KEY, next);
  }, []);
  return [size, pick] as const;
}

export function markSeen(id: string) {
  const seen = load<string[]>(SEEN_KEY, []);
  if (!seen.includes(id)) save(SEEN_KEY, [...seen, id]);
}

function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** One mixed round. Cards never opened on this device come first, so a new round brings new cards. */
export function pickRound<T extends { id: string }>(pool: T[], size: number): T[] {
  const seen = new Set(load<string[]>(SEEN_KEY, []));
  return [...shuffle(pool.filter((c) => !seen.has(c.id))), ...shuffle(pool.filter((c) => seen.has(c.id)))].slice(0, size);
}

export interface Round {
  title: string;
  unit: 'ใบ' | 'คำ';
  pool: StudyCard[];
  size: number;
  /** The page it was started from. */
  back: { label: string; href: string };
  /** The next lesson's summary, offered when the round is done. */
  next?: { label: string; href: string };
}

let current: Round | null = null;

/** The round that /kru/round shows. Kept in memory only: it is a mix made for this visit. */
export const currentRound = () => current;
export const setRound = (round: Round) => {
  current = round;
};
