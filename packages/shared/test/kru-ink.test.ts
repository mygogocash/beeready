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

describe('writing mode: redo, pen styles, placed items', () => {
  it('redo walks forward again after undo, and a new step clears it', async () => {
    const { redo } = await import('../src/kru/ink');
    let h: InkHistory<number[]> = { past: [], present: [] };
    h = commit(h, [1]);
    h = commit(h, [1, 2]);
    h = undo(h);
    expect(h.present).toEqual([1]);
    h = redo(h);
    expect(h.present).toEqual([1, 2]);
    expect(redo(h)).toBe(h);
    h = undo(h);
    h = commit(h, [1, 3]);
    expect(h.future).toEqual([]);
  });

  it('keeps valid pen styles, notes and stickers, and drops bad ones', () => {
    const pen = { tool: 'pen', color: '#2B1A10', size: 2, w: 800, points: [[1, 1]] };
    const note = { kind: 'text', id: 'a1', x: 10, y: 20, w: 800, scale: 1, text: 'จำ!', font: 'sarabun', bold: true, underline: false, color: '#2563EB' };
    const sticker = { kind: 'sticker', id: 'b2', x: 5, y: 5, w: 800, scale: 1.5, sticker: 'bee-thumbs-up' };
    const doc = parseInk({
      v: 1,
      strokes: [{ ...pen, style: 'pencil' }, { ...pen, style: 'crayon' }],
      items: [note, sticker, { ...note, font: 'comic' }, { ...sticker, scale: 99 }, { ...sticker, sticker: '../x' }, { ...note, text: 'x'.repeat(600) }],
    });
    expect(doc.strokes).toHaveLength(1);
    expect(doc.strokes[0].style).toBe('pencil');
    expect(doc.items).toEqual([note, sticker]);
    expect(parseInk({ v: 1, strokes: [] }).items).toBeUndefined();
  });

  it('places items by the same page-size rule as strokes', async () => {
    const { itemFits } = await import('../src/kru/ink');
    const s = { kind: 'sticker' as const, id: 'x', x: 0, y: 0, w: 800, h: 2000, scale: 1, sticker: 'bee-ready' };
    expect(itemFits(s, 801, 2003)).toBe(true);
    expect(itemFits(s, 1000, 2000)).toBe(false);
    expect(itemFits(s, 800, 2600)).toBe(false);
  });

  it('round-trips native Skia / Apple Pencil strokes through JSON and parseInk', () => {
    const nativeStrokes: InkStroke[] = [
      { tool: 'pen', color: '#2B1A10', size: 3.1, w: 820, h: 1180, points: [[12.5, 24], [18.2, 30.4], [25, 36.8]] },
      { tool: 'pen', style: 'pencil', color: '#6B7280', size: 2.8, w: 820, h: 1180, points: [[40, 40], [60, 45]] },
      { tool: 'pen', style: 'marker', color: '#2563EB', size: 12.4, w: 820, h: 1180, points: [[80, 90]] },
      { tool: 'highlighter', color: '#FFC93C', size: 28.5, w: 820, h: 1180, points: [[10, 100], [200, 100]] },
    ];
    const encoded = JSON.stringify({ v: 1, strokes: nativeStrokes });
    const decoded = parseInk(JSON.parse(encoded));
    expect(decoded.v).toBe(1);
    expect(decoded.strokes).toEqual(nativeStrokes);
    expect(decoded.items).toBeUndefined();
    // Out-of-range sizes (above 64 or non-positive) are rejected by parseInk.
    expect(parseInk({ v: 1, strokes: [{ ...nativeStrokes[0], size: 65 }, { ...nativeStrokes[0], size: 0 }] }).strokes).toEqual([]);
  });
});
