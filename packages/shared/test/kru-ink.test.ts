import { describe, expect, it } from 'vitest';

import { type InkHistory, type InkStroke, addPoint, commit, eraseHits, eraseSweep, inkFits, parseInk, strokePath, undo } from '../src/kru/ink';

const stroke = (points: [number, number][], tool: 'pen' | 'highlighter' = 'pen'): InkStroke => ({
  tool,
  color: '#1F2937',
  size: tool === 'pen' ? 2.5 : 16,
  w: 800,
  points,
});

describe('ink', () => {
  it('skips points that are too close', () => {
    const a = addPoint([], [0, 0]);
    expect(addPoint(a, [0.5, 0.5])).toBe(a);
    expect(addPoint(a, [5, 0])).toHaveLength(2);
  });

  it('builds a smooth path, and a dot for one point', () => {
    expect(strokePath([[1, 1]])).toBe('M1 1 L1.1 1.1');
    expect(strokePath([[0, 0], [10, 0], [20, 10]])).toBe('M0 0 Q10 0 15 5 L20 10');
    expect(strokePath([[0, 0], [10, 0]], 2)).toBe('M0 0 L20 0');
  });

  it('a fast eraser drag erases what it crossed between two reported points', () => {
    const line = stroke([[100, 0], [100, 10]]);
    // Neither end is near the stroke, but the path between them crosses it.
    expect(eraseHits([line], [0, 5])).toEqual([]);
    expect(eraseHits([line], [200, 5])).toEqual([]);
    expect(eraseSweep([line], [0, 5], [200, 5])).toEqual([0]);
    expect(eraseSweep([line], [0, 50], [200, 50])).toEqual([]);
    // A dot 13 px from the middle of a drag, within the reach (radius + half its size).
    const dot: InkStroke = { tool: 'pen', color: '#1F2937', size: 2.5, w: 800, points: [[106, 113]] };
    expect(eraseSweep([dot], [100, 100], [124, 100])).toEqual([0]);
    expect(eraseSweep([dot], [100, 80], [124, 80])).toEqual([]);
  });

  it('erases strokes near a point or a segment', () => {
    const strokes = [stroke([[0, 0], [100, 0]]), stroke([[0, 50], [0, 60]]), stroke([[200, 200]], 'highlighter')];
    expect(eraseHits(strokes, [50, 5])).toEqual([0]);
    expect(eraseHits(strokes, [50, 40])).toEqual([]);
    expect(eraseHits(strokes, [215, 200])).toEqual([2]);
    // The curve as drawn: [84,18] is on it, though 16 px from the corner's straight segments.
    const corner: InkStroke = { tool: 'pen', color: '#1F2937', size: 2.5, w: 800, points: [[0, 0], [100, 0], [100, 100]] };
    expect(eraseHits([corner], [84, 18], 0, 0.5)).toEqual([0]);
    // Drawn on an 800 px page: erasable there, but not shown (so never erased) on a 400 px one.
    const dot: InkStroke = { tool: 'pen', color: '#1F2937', size: 2.5, w: 800, points: [[300, 200]] };
    expect(eraseHits([dot], [300, 200], 801)).toEqual([0]);
    expect(eraseHits([dot], [300, 200], 400)).toEqual([]);
    expect(eraseHits([dot], [150, 100], 400)).toEqual([]);
  });

  it('shows a stroke only at the page width it was drawn at (the text reflows at others)', () => {
    const s: InkStroke = { tool: 'pen', color: '#1F2937', size: 2.5, w: 780, points: [[1, 1]] };
    expect([0, 778, 780, 782].map((w) => inkFits(s, w))).toEqual([true, true, true, true]);
    expect([777, 1100].map((w) => inkFits(s, w))).toEqual([false, false]);
  });

  it('hides a stroke while the content is another height (quiz explanations moved the text)', () => {
    const s: InkStroke = { tool: 'pen', color: '#1F2937', size: 2.5, w: 780, h: 2000, points: [[1, 1]] };
    expect([0, 1996, 2000, 2006].map((h) => inkFits(s, 780, h))).toEqual([true, true, true, true]);
    expect([1900, 2200].map((h) => inkFits(s, 780, h))).toEqual([false, false]);
    // Older strokes carry no height: always shown at their width.
    expect(inkFits({ ...s, h: undefined }, 780, 2200)).toBe(true);
    expect(eraseHits([s], [1, 1], 780, undefined, 2200)).toEqual([]);
  });

  it('undo steps back through committed states', () => {
    let h: InkHistory = { past: [], present: [] };
    const one = [stroke([[0, 0]])];
    h = commit(h, one);
    h = commit(h, []);
    expect(h.present).toEqual([]);
    h = undo(h);
    expect(h.present).toBe(one);
    h = undo(undo(h));
    expect(h.present).toEqual([]);
    expect(h.past).toHaveLength(0);
  });

  it('drops malformed saved strokes', () => {
    const ok = stroke([[1, 2]]);
    const doc = parseInk({ v: 1, strokes: [ok, { ...ok, color: 'red' }, { ...ok, points: [[1, 'x']] }, null] });
    expect(doc.strokes).toEqual([ok]);
    expect(parseInk('nope').strokes).toEqual([]);
  });
});
