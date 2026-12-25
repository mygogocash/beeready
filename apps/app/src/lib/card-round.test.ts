// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { beforeEach, describe, expect, test } from 'bun:test';

import { markSeen, pickRound, roundSteps } from './card-round';

const pool = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}` }));

beforeEach(() => {
  const kept = new Map<string, string>();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
});

describe('round sizes', () => {
  const sizes = (total: number) => roundSteps(total).map((x) => x.n);
  test('10 to 50 when there are enough cards', () => {
    expect(sizes(1002)).toEqual([10, 20, 30, 40, 50]);
    expect(sizes(50)).toEqual([10, 20, 30, 40, 50]);
  });
  test('the last step is all the cards when there are fewer than 50', () => {
    expect(sizes(29)).toEqual([10, 20, 29]);
    expect(sizes(10)).toEqual([10]);
    expect(sizes(3)).toEqual([3]);
  });
  test('the saved size of the last step is enough to take every card', () => {
    for (let total = 1; total < 60; total++) {
      const last = roundSteps(total).at(-1)!;
      expect(Math.min(Number(last.s), total)).toBe(last.n);
    }
  });
});

describe('pickRound', () => {
  test('gives the asked number, each card once', () => {
    const ids = pickRound(pool(40), 10).map((c) => c.id);
    expect(ids).toHaveLength(10);
    expect(new Set(ids).size).toBe(10);
  });
  test('gives all cards when there are fewer than asked', () => {
    expect(pickRound(pool(4), 10)).toHaveLength(4);
  });
  test('cards never opened come first', () => {
    for (let i = 0; i < 15; i++) markSeen(`c${i}`);
    const ids = pickRound(pool(20), 10).map((c) => c.id);
    for (const fresh of ['c15', 'c16', 'c17', 'c18', 'c19']) expect(ids.slice(0, 5)).toContain(fresh);
  });
});
