// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { describe, expect, test } from 'bun:test';

import { checkoutHref, parsePlanIntent } from './plan-intent';

const NOW = 1_800_000_000_000;
const at = (plan: unknown, age: number) => JSON.stringify({ plan, at: NOW - age });

describe('parsePlanIntent', () => {
  test('keeps a fresh pick', () => {
    expect(parsePlanIntent(at('year', 0), NOW)).toBe('year');
    expect(parsePlanIntent(at('month', 59 * 60_000), NOW)).toBe('month');
  });
  test('drops an old, future, unknown or broken one', () => {
    expect(parsePlanIntent(at('year', 61 * 60_000), NOW)).toBeNull();
    expect(parsePlanIntent(at('year', -1), NOW)).toBeNull();
    expect(parsePlanIntent(at('week', 0), NOW)).toBeNull();
    for (const raw of [null, '', 'x', 'null', '{}', '3']) expect(parsePlanIntent(raw, NOW)).toBeNull();
  });
  test('links to the checkout of that plan', () => {
    expect(checkoutHref('month')).toBe('/kru/checkout?plan=month');
  });
});
