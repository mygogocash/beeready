// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { describe, expect, test } from 'bun:test';

import { PILL_INSET, PILL_WIDTH, TAB_ICON, isTabPage, pathHasTabs, tabIndexFor, tabPositions } from './tab-layout';

const LABELS = [50, 50, 54, 48];

describe('tab bar layout', () => {
  for (const width of [285, 325, 367, 405, 785]) {
    for (const picked of [-1, 0, 1, 2, 3]) {
      test(`gaps are equal at width ${width}, tab ${picked}`, () => {
        const { pillX, iconX } = tabPositions(width, picked, LABELS);
        const left = iconX.map((x, i) => (i === picked ? pillX : x));
        const right = left.map((x, i) => x + (i === picked ? PILL_WIDTH : TAB_ICON));
        const gaps = left.slice(1).map((x, i) => x - right[i]);
        for (const g of gaps) expect(g).toBeCloseTo(gaps[0], 5);
        expect(gaps[0]).toBeGreaterThan(8);
        if (picked === 0) expect(pillX).toBe(PILL_INSET);
        if (picked === 3) expect(width - pillX - PILL_WIDTH).toBeCloseTo(PILL_INSET, 5);
      });
    }
  }

  test('icon and name are centred in the pill', () => {
    const { pillX, iconX } = tabPositions(367, 2, LABELS);
    expect(iconX[2] - pillX).toBeCloseTo((PILL_WIDTH - TAB_ICON - 6 - LABELS[2]) / 2, 5);
  });
});

describe('tab for a page', () => {
  test('study pages keep home blue; account pages pick none', () => {
    expect(tabIndexFor('/kru')).toBe(0);
    expect(tabIndexFor('/kru/part')).toBe(0);
    expect(tabIndexFor('/kru/notification-settings')).toBe(2);
    expect(tabIndexFor('/kru/plans')).toBe(-1);
  });
  test('only the four main pages fade', () => {
    expect(['/kru', '/kru/saved', '/kru/notifications', '/kru/profile'].every(isTabPage)).toBe(true);
    expect(isTabPage('/kru/part')).toBe(false);
  });
  test('sign-in, public and receipt pages have no bar', () => {
    expect(pathHasTabs('/kru/part')).toBe(true);
    expect(pathHasTabs('/kru/login')).toBe(false);
    expect(pathHasTabs('/kru/receipt')).toBe(false);
    expect(pathHasTabs('/free')).toBe(false);
  });
});
