// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { describe, expect, test } from 'bun:test';

import { parseStartIntent } from './start-intent';

const NOW = 1_800_000_000_000;
const at = (start: unknown, age: number) => JSON.stringify({ start, at: NOW - age });

describe('parseStartIntent', () => {
  test('keeps a fresh full-set start for an hour', () => {
    expect(parseStartIntent(at('full-set', 0), NOW)).toBe(true);
    expect(parseStartIntent(at('full-set', 60 * 60_000), NOW)).toBe(true);
    expect(parseStartIntent(at('full-set', 60 * 60_000 + 1), NOW)).toBe(false);
  });

  test('ignores nothing stored, broken values, other values and a clock that moved back', () => {
    for (const v of [null, '', '{', 'null', '1', at('other', 0), JSON.stringify({ start: 'full-set' }), at('full-set', -1)]) {
      expect(parseStartIntent(v, NOW)).toBe(false);
    }
  });
});
