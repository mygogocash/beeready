import { describe, expect, it } from 'vitest';

import { PORTFOLIO_SECTIONS, emptyPortfolioProgress, portfolioPct, sanitizePortfolioProgress, toggleTick } from '../src/kru/portfolio';

describe('portfolio checklist', () => {
  it('toggles ticks and counts the percent', () => {
    let p = emptyPortfolioProgress();
    expect(portfolioPct(p)).toBe(0);
    p = toggleTick(p, 'profile', 1);
    p = toggleTick(p, 'profile', 0);
    expect(p.ticks.profile).toEqual([0, 1]);
    p = toggleTick(p, 'profile', 1);
    expect(p.ticks.profile).toEqual([0]);
    p = toggleTick(p, 'profile', 0);
    expect(p.ticks).toEqual({});
  });
  it('drops unknown sections and out-of-range ticks from storage', () => {
    const p = sanitizePortfolioProgress({ ticks: { profile: [0, 0, 99, -1, 1.5, 'x'], nope: [0] }, notes: { profile: 'ok', nope: 'x', ethics: 5 } });
    expect(p).toEqual({ ticks: { profile: [0] }, notes: { profile: 'ok' } });
    expect(sanitizePortfolioProgress('junk')).toEqual(emptyPortfolioProgress());
  });
  it('ticks everything gives 100', () => {
    const ticks = Object.fromEntries(PORTFOLIO_SECTIONS.map((s) => [s.id, s.checklist.map((_, i) => i)]));
    expect(portfolioPct({ ticks, notes: {} })).toBe(100);
  });
});
