/**
 * Ink on the lesson page (iPad: the whole page is paper). Pure geometry and state, so the web
 * layer only handles pointer events and drawing. Points are CSS pixels relative to the page
 * content box; `w` is that box's width when the stroke was drawn. The lesson text reflows at
 * another width (a rotated tablet), so a stroke is shown only at the width it was drawn at (see
 * inkFits): it comes back, in place, when the page is that wide again.
 */
export type InkTool = 'hand' | 'pen' | 'highlighter' | 'eraser';
export type InkPoint = [x: number, y: number];
/** How a pen line looks (writing mode). Absent: the plain pen. */
export type InkPenStyle = 'pen' | 'pencil' | 'marker';
export interface InkStroke {
  tool: 'pen' | 'highlighter';
  style?: InkPenStyle;
  color: string;
  size: number;
  w: number;
  /** The page content's height when drawn (absent on older strokes): see inkFits. */
  h?: number;
  points: InkPoint[];
}
/** Fonts a typed note can use: the app's own (Sarabun, Space Grotesk, Noto Sans Thai). */
export const INK_FONTS = ['sarabun', 'grotesk', 'noto'] as const;
export type InkFont = (typeof INK_FONTS)[number];

/**
 * A typed note or a sticker placed on the page (writing mode). x/y are its top-left corner in the
 * same page coordinates as strokes, `w`/`h` the page size it was placed at (see inkFits), and
 * `scale` its pinch zoom.
 */
export type InkItem =
  | { kind: 'text'; id: string; x: number; y: number; w: number; h?: number; scale: number; text: string; font: InkFont; bold: boolean; underline: boolean; color: string }
  | { kind: 'sticker'; id: string; x: number; y: number; w: number; h?: number; scale: number; sticker: string };

export interface InkDoc {
  v: 1;
  strokes: InkStroke[];
  items?: InkItem[];
}

/** Everything drawn or placed on one lesson page. */
export interface InkPage {
  strokes: InkStroke[];
  items: InkItem[];
}

/** Writing-mode palette: the quick colours first. */
export const INK_PALETTE = ['#2B1A10', '#2563EB', '#DC2626', '#FFC93C', '#6B7280', '#0EA5E9', '#16A34A', '#F97316', '#EC4899', '#8B5CF6', '#14B8A6', '#FFFFFF'] as const;

/** Line width per pen style and size step (1-4). */
export const INK_WIDTHS = {
  pen: [1.5, 2.5, 4, 6],
  pencil: [1.2, 2, 3, 4.5],
  marker: [5, 7, 10, 14],
  highlighter: [10, 16, 22, 30],
} as const;
/** A pencil line is a little see-through, like graphite. */
export const PENCIL_OPACITY = 0.7;
export const ITEM_SCALE = { min: 0.4, max: 4 } as const;
export const TEXT_MAX = 500;

export const INK_COLORS = ['#1F2937', '#2563EB', '#DC2626'] as const;
export const INK_SIZE = { pen: 2.5, highlighter: 16 } as const;
export const HIGHLIGHT_OPACITY = 0.35;
export const ERASER_RADIUS = 12;
export const INK_HISTORY = 50;
/** Ignore pointer moves closer than this to the last point (px). */
export const MIN_STEP = 1.5;

export const EMPTY_INK: InkDoc = { v: 1, strokes: [] };

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Adds a point unless it is too close to the previous one. Returns the same array when skipped. */
export function addPoint(points: InkPoint[], p: InkPoint): InkPoint[] {
  const last = points[points.length - 1];
  if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < MIN_STEP) return points;
  return [...points, [round(p[0]), round(p[1])]];
}

const round = (n: number) => Math.round(n * 10) / 10;

/** Smooth SVG path through the points (quadratic curves through the midpoints). */
export function strokePath(points: InkPoint[], scale = 1): string {
  if (points.length === 0) return '';
  const s = (p: InkPoint) => `${round(p[0] * scale)} ${round(p[1] * scale)}`;
  if (points.length === 1) {
    const [x, y] = points[0];
    return `M${s([x, y])} L${s([x + 0.1, y + 0.1])}`;
  }
  let d = `M${s(points[0])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    d += ` Q${s(a)} ${s([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])}`;
  }
  return `${d} L${s(points[points.length - 1])}`;
}

/** Widths this close (px) count as the same page layout (rounding, a scrollbar). */
export const INK_WIDTH_TOLERANCE = 2;
/** Heights this close (px) count as the same content layout. */
export const INK_HEIGHT_TOLERANCE = 6;

/**
 * The stroke sits on the text it was drawn over only at the page width it was drawn at: the text
 * reflows at any other width, so it is not shown then (width 0: not measured yet, all shown).
 */
export function inkFits(stroke: InkStroke, width: number, height = 0): boolean {
  if (width && stroke.w && Math.abs(stroke.w - width) > INK_WIDTH_TOLERANCE) return false;
  // The content grew or shrank since (quiz explanations opened above a question): what it was
  // drawn over has moved, so it is kept but not shown until the content is that tall again.
  if (height && typeof stroke.h === 'number' && stroke.h > 0 && Math.abs(stroke.h - height) > INK_HEIGHT_TOLERANCE) return false;
  return true;
}

type ControlBounds = [minX: number, minY: number, maxX: number, maxY: number];
const renderedLineCache = new WeakMap<InkStroke, { points: InkPoint[]; bounds: ControlBounds | null; line?: InkPoint[] }>();

function cachedBounds(st: InkStroke): ControlBounds | null {
  const hit = renderedLineCache.get(st);
  if (hit && hit.points === st.points) return hit.bounds;
  const bounds = controlBounds(st.points);
  renderedLineCache.set(st, { points: st.points, bounds });
  return bounds;
}

function cachedRenderedLine(st: InkStroke): InkPoint[] {
  let hit = renderedLineCache.get(st);
  if (!hit || hit.points !== st.points) {
    hit = { points: st.points, bounds: controlBounds(st.points) };
    renderedLineCache.set(st, hit);
  }
  if (!hit.line) hit.line = renderedLine(st.points, 1);
  return hit.line;
}

function controlBounds(points: InkPoint[]): ControlBounds | null {
  if (points.length === 0) return null;
  let minX = points[0]![0];
  let maxX = minX;
  let minY = points[0]![1];
  let maxY = minY;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

/**
 * Indexes of strokes the eraser at `p` touches: within the radius of the line as it is drawn
 * (strokePath's curves). Strokes not shown at this page `width` (inkFits) are never touched.
 */
export function eraseHits(strokes: InkStroke[], p: InkPoint, width = 0, radius = ERASER_RADIUS, height = 0): number[] {
  const hits: number[] = [];
  const px = p[0];
  const py = p[1];
  strokes.forEach((st, i) => {
    if (!inkFits(st, width, height)) return;
    const reach = radius + st.size / 2;
    const box = cachedBounds(st);
    if (!box) return;
    // Quadratic curves stay inside their control points' convex hull, so the AABB is exact for quick-reject.
    if (px < box[0] - reach || px > box[2] + reach || py < box[1] - reach || py > box[3] + reach) return;
    const pts = cachedRenderedLine(st);
    for (let j = 0; j < pts.length; j++) {
      const a = pts[j];
      const b = pts[j + 1] ?? a;
      if (segmentDistance(p, a, b) <= reach) {
        hits.push(i);
        return;
      }
    }
  });
  return hits;
}

/**
 * The strokes an eraser touches on its way from `from` to `to` (one pointer move), so a fast drag
 * erases everything it crossed, not only what lies under the points the browser reported: the
 * distance from the drag segment to each drawn segment (a dot is a segment of length 0).
 */
export function eraseSweep(strokes: InkStroke[], from: InkPoint, to: InkPoint, width = 0, radius = ERASER_RADIUS, height = 0): number[] {
  const hits: number[] = [];
  const segMinX = Math.min(from[0], to[0]);
  const segMaxX = Math.max(from[0], to[0]);
  const segMinY = Math.min(from[1], to[1]);
  const segMaxY = Math.max(from[1], to[1]);
  strokes.forEach((st, i) => {
    if (!inkFits(st, width, height)) return;
    const reach = radius + st.size / 2;
    const box = cachedBounds(st);
    if (!box) return;
    if (segMaxX < box[0] - reach || segMinX > box[2] + reach || segMaxY < box[1] - reach || segMinY > box[3] + reach) return;
    const pts = cachedRenderedLine(st);
    for (let j = 0; j < pts.length; j++) {
      if (segmentsDistance(from, to, pts[j]!, pts[j + 1] ?? pts[j]!) <= reach) {
        hits.push(i);
        return;
      }
    }
  });
  return hits;
}

/** The shortest distance between segments p1-p2 and q1-q2. */
function segmentsDistance(p1: InkPoint, p2: InkPoint, q1: InkPoint, q2: InkPoint): number {
  const cross = (o: InkPoint, a: InkPoint, b: InkPoint) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const d1 = cross(q1, q2, p1);
  const d2 = cross(q1, q2, p2);
  const d3 = cross(p1, p2, q1);
  const d4 = cross(p1, p2, q2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(segmentDistance(p1, q1, q2), segmentDistance(p2, q1, q2), segmentDistance(q1, p1, p2), segmentDistance(q2, p1, p2));
}

/** Steps per curve when strokePath's quadratic curves are flattened for hit testing. */
const CURVE_STEPS = 8;

/** The polyline strokePath draws through `points` (its curves flattened), scaled. */
function renderedLine(points: InkPoint[], scale: number): InkPoint[] {
  const sc = (q: InkPoint): InkPoint => [q[0] * scale, q[1] * scale];
  if (points.length <= 2) return points.map(sc);
  const out: InkPoint[] = [sc(points[0])];
  let from = points[0];
  for (let i = 1; i < points.length - 1; i++) {
    const c = points[i];
    const n = points[i + 1];
    const to: InkPoint = [(c[0] + n[0]) / 2, (c[1] + n[1]) / 2];
    for (let k = 1; k <= CURVE_STEPS; k++) {
      const t = k / CURVE_STEPS;
      const u = 1 - t;
      out.push(sc([u * u * from[0] + 2 * u * t * c[0] + t * t * to[0], u * u * from[1] + 2 * u * t * c[1] + t * t * to[1]]));
    }
    from = to;
  }
  out.push(sc(points[points.length - 1]));
  return out;
}

function segmentDistance(p: InkPoint, a: InkPoint, b: InkPoint): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Undo history: a capped list of earlier states, and the undone ones for redo. */
export interface InkHistory<T = InkStroke[]> {
  past: T[];
  present: T;
  future?: T[];
}

export function commit<T>(h: InkHistory<T>, next: T): InkHistory<T> {
  if (next === h.present) return h;
  return { past: [...h.past, h.present].slice(-INK_HISTORY), present: next, future: [] };
}

export function undo<T>(h: InkHistory<T>): InkHistory<T> {
  if (h.past.length === 0) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...(h.future ?? [])] };
}

export function redo<T>(h: InkHistory<T>): InkHistory<T> {
  const f = h.future ?? [];
  if (f.length === 0) return h;
  return { past: [...h.past, h.present].slice(-INK_HISTORY), present: f[0], future: f.slice(1) };
}

/** Whether a placed item sits where it was placed at this page size (same rule as strokes). */
export function itemFits(item: InkItem, width: number, height = 0): boolean {
  return inkFits({ tool: 'pen', color: '#000000', size: 1, w: item.w, h: item.h, points: [] }, width, height);
}

/** Reads a saved doc, dropping anything malformed (storage is user-controlled). */
export function parseInk(raw: unknown): InkDoc {
  if (!raw || typeof raw !== 'object' || (raw as InkDoc).v !== 1 || !Array.isArray((raw as InkDoc).strokes)) {
    return EMPTY_INK;
  }
  const strokes = (raw as InkDoc).strokes.filter(
    (s): s is InkStroke =>
      !!s &&
      (s.tool === 'pen' || s.tool === 'highlighter') &&
      (s.style === undefined || s.style === 'pen' || s.style === 'pencil' || s.style === 'marker') &&
      typeof s.color === 'string' &&
      HEX.test(s.color) &&
      num(s.size) &&
      s.size > 0 &&
      s.size <= 64 &&
      num(s.w) &&
      s.w > 0 &&
      (s.h === undefined || num(s.h)) &&
      Array.isArray(s.points) &&
      s.points.length > 0 &&
      s.points.every((p) => Array.isArray(p) && p.length === 2 && p.every(num)),
  );
  const rawItems = (raw as InkDoc).items;
  const items = Array.isArray(rawItems) ? rawItems.filter(isItem) : [];
  return items.length ? { v: 1, strokes, items } : { v: 1, strokes };
}

const num = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

function isItem(i: unknown): i is InkItem {
  if (!i || typeof i !== 'object') return false;
  const it = i as Record<string, unknown>;
  if (typeof it.id !== 'string' || it.id.length > 40 || !num(it.x) || !num(it.y) || !num(it.w) || (it.w as number) <= 0) return false;
  if (it.h !== undefined && !num(it.h)) return false;
  if (!num(it.scale) || (it.scale as number) < ITEM_SCALE.min || (it.scale as number) > ITEM_SCALE.max) return false;
  if (it.kind === 'sticker') return typeof it.sticker === 'string' && /^[a-z0-9-]{1,40}$/.test(it.sticker);
  if (it.kind === 'text')
    return (
      typeof it.text === 'string' &&
      it.text.length <= TEXT_MAX &&
      (INK_FONTS as readonly string[]).includes(it.font as string) &&
      typeof it.bold === 'boolean' &&
      typeof it.underline === 'boolean' &&
      typeof it.color === 'string' &&
      HEX.test(it.color)
    );
  return false;
}

export function isInkColor(c: string): boolean {
  return HEX.test(c);
}
