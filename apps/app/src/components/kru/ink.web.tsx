import {
  EMPTY_INK,
  HIGHLIGHT_OPACITY,
  INK_COLORS,
  INK_SIZE,
  type InkHistory,
  type InkPoint,
  type InkStroke,
  type InkTool,
  addPoint,
  commit,
  eraseHits,
  eraseSweep,
  inkFits,
  isInkColor,
  parseInk,
  strokePath,
  undo as undoInk,
} from '@beeready/shared';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

import { showToast } from '@/lib/kru-toast';
import { KRU_INK_PREFIX, kruWritesBlocked, onAccountDeleted, onKruWritesChange, wasDeleted } from '@/lib/store';

/**
 * iPad ink for the lesson page: the whole page is paper. Tools: hand (scroll), pen, highlighter,
 * eraser, 3 colours plus a custom one, undo, and an icon-only export that prints the page with
 * the handwriting (the browser's "Save as PDF"). With an Apple Pencil, fingers keep scrolling
 * and only the pencil writes. Ink is kept on this device per learner and lesson (server sync comes
 * later), under a bee.* key, so clearing BeeReady from the device clears it too.
 *
 * The export leaves out the header and footer. The toolbar shows on tablets (coarse pointer, 700px+ wide) or with ?ink=1; desktop and phones
 * get the plain page, as designed.
 */
const key = (userId: string, lessonId: string) => `${KRU_INK_PREFIX}${userId}.${lessonId}`;

function load(storageKey: string): InkStroke[] {
  try {
    return parseInk(JSON.parse(localStorage.getItem(storageKey) ?? 'null')).strokes;
  } catch {
    return EMPTY_INK.strokes;
  }
}

function wantsInk(): boolean {
  if (new URLSearchParams(window.location.search).get('ink') === '1') return true;
  return window.matchMedia('(pointer: coarse) and (min-width: 700px)').matches;
}

const PRINT_CSS = `
@media print {
  [data-ink-toolbar], [data-testid="kru-header"], [data-testid="kru-footer"], [data-testid="kru-toast"] { display: none !important; }
  [data-ink-mark] { display: block !important; }
  body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  /* Let the page's scroll view grow so every page prints, not just the first screen. */
  html, body, #root, div:has([data-testid="ink-page"]) {
    height: auto !important; max-height: none !important; overflow: visible !important; flex: none !important;
  }
}`;

/** A4 printable width in CSS px (210mm minus default margins), for the export scale. */
const PRINT_WIDTH = 700;

/**
 * Keeps the page at its on-screen width when printing, whatever the paper, so the text never
 * reflows under the handwriting: a wider page is scaled down to fit, a narrower one keeps its size.
 */
const printFit = (w: number) =>
  w > 0
    ? `@media print { [data-testid="ink-page"] { width: ${w}px !important; min-width: ${w}px !important; max-width: ${w}px !important;${
        w > PRINT_WIDTH ? ` zoom: ${(PRINT_WIDTH / w).toFixed(4)};` : ''
      } } }`
    : '';

export function LessonInk({ userId, lessonId, children }: { userId: string; lessonId: string; children: ReactNode }) {
  const storageKey = key(userId, lessonId);
  const [enabled, setEnabled] = useState(false);
  const [tool, setTool] = useState<InkTool>('hand');
  const [color, setColor] = useState<string>(INK_COLORS[0]);
  const [custom, setCustom] = useState<string | null>(null);
  const [hist, setHist] = useState<InkHistory>({ past: [], present: [] });
  const [live, setLive] = useState<InkStroke | null>(null);
  const [width, setWidth] = useState(0);
  // The content's height: strokes drawn at another height are not shown (see inkFits).
  const [height, setHeight] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const penSeen = useRef(false);
  const warned = useRef(false);
  const drawing = useRef<{ id: number; stroke: InkStroke } | null>(null);
  const erasing = useRef<{ id: number; last: InkPoint; start: InkStroke[]; left: InkStroke[] } | null>(null);

  useEffect(() => {
    setEnabled(wantsInk());
    setHist({ past: [], present: load(storageKey) });
    setLoadedFor(storageKey);
  }, [storageKey]);

  // The tools follow the viewport: a split view widened past 700 px (or narrowed) turns them on
  // (or off) without a reload; ?ink=1 keeps them on.
  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse) and (min-width: 700px)');
    const on = () => setEnabled(wantsInk());
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);

  // Printing: the paper's width could switch the lesson's own breakpoints (a column stacking under
  // another), moving the text from under the strokes. Each element keeps its on-screen width and
  // flex direction while printing, and gets its own style back afterwards.
  useEffect(() => {
    let frozen: { el: HTMLElement; style: string | null }[] = [];
    const before = () => {
      const root = box.current;
      if (!root) return;
      frozen = [];
      for (const el of [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]) {
        if (!(el instanceof HTMLElement) || el.closest('svg')) continue;
        const cs = getComputedStyle(el);
        frozen.push({ el, style: el.getAttribute('style') });
        el.style.width = `${el.getBoundingClientRect().width}px`;
        el.style.flexShrink = '0';
        if (cs.display.includes('flex')) {
          el.style.flexDirection = cs.flexDirection;
          el.style.flexWrap = cs.flexWrap;
        }
      }
    };
    const after = () => {
      for (const { el, style } of frozen) {
        if (style === null) el.removeAttribute('style');
        else el.setAttribute('style', style);
      }
      frozen = [];
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);

  // Bumped after each deletion check, so strokes held back while it was pending are saved once
  // the deletion is ruled out (a confirmed deletion keeps them out).
  const [writeCheck, setWriteCheck] = useState(0);
  // A deletion of this learner, known in any tab: drop the handwriting on screen too (it can no
  // longer be printed from this tab), not only the stored copy.
  useEffect(
    () =>
      onAccountDeleted(() => {
        if (!wasDeleted(userId)) return;
        setHist({ past: [], present: [] });
        setLive(null);
        drawing.current = null;
        erasing.current = null;
      }),
    [userId],
  );
  const withheld = useRef(false);
  useEffect(
    () =>
      onKruWritesChange(() => {
        // Retry only a save that a pending deletion held back: an idle tab must not rewrite its
        // older strokes over another tab's.
        if (withheld.current) setWriteCheck((n) => n + 1);
      }),
    [],
  );

  useEffect(() => {
    // Only into the key these strokes were loaded from (never one learner's ink under another's).
    if (loadedFor !== storageKey) return;
    // An account deleted in this browser (another tab) must not get its handwriting back.
    if (kruWritesBlocked(userId)) {
      withheld.current = true;
      return;
    }
    withheld.current = false;
    try {
      if (hist.present.length) localStorage.setItem(storageKey, JSON.stringify({ v: 1, strokes: hist.present }));
      else localStorage.removeItem(storageKey);
    } catch {
      // Storage full or blocked: the ink still works for this visit, but say it won't be kept.
      if (!warned.current) {
        warned.current = true;
        showToast('บันทึกลายมือไว้ในเครื่องนี้ไม่ได้ (พื้นที่เต็มหรือถูกปิดไว้) ลายมือจะหายเมื่อปิดหน้านี้ ส่งออกเป็น PDF เก็บไว้ก่อนได้', 'error');
      }
    }
  }, [hist.present, storageKey, loadedFor, userId, writeCheck]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setWidth(el.clientWidth);
      setHeight(el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pointAt = (e: React.PointerEvent): InkPoint => {
    const r = box.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  // Fingers scroll once a pencil has been used (palm rejection); otherwise any pointer writes.
  const writes = (e: React.PointerEvent) => tool !== 'hand' && (e.pointerType === 'pen' || !penSeen.current);

  // A finger after a pencil: the layer keeps touch-action none (so the browser never turns a
  // pencil stroke into a page scroll), and the finger scrolls the page here instead.
  const panning = useRef<{ id: number; y: number; scroller: Element } | null>(null);

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'pen') penSeen.current = true;
    if (e.pointerType === 'touch' && penSeen.current && !panning.current) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is rejected by the browser.
      }
      panning.current = { id: e.pointerId, y: e.clientY, scroller: scrollerOf(e.currentTarget) };
      return;
    }
    if (!writes(e) || drawing.current || erasing.current) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is rejected by the browser.
    }
    const p = pointAt(e);
    if (tool === 'eraser') {
      const hits = new Set(eraseHits(hist.present, p, width, undefined, height));
      // No hit: the same array, so a drag that erases nothing adds no undo step.
      erasing.current = { id: e.pointerId, last: p, start: hist.present, left: hits.size ? hist.present.filter((_, i) => !hits.has(i)) : hist.present };
      setHist((h) => ({ ...h, present: erasing.current!.left }));
      return;
    }
    const t = tool as 'pen' | 'highlighter';
    drawing.current = { id: e.pointerId, stroke: { tool: t, color, size: INK_SIZE[t], w: width || 1, ...(height ? { h: height } : {}), points: [p] } };
    setLive(drawing.current.stroke);
  };

  // Erases what the eraser crossed since its last point (fast drags skip over strokes otherwise).
  const sweep = (er: NonNullable<typeof erasing.current>, p: InkPoint) => {
    const hits = new Set(eraseSweep(er.left, er.last, p, width, undefined, height));
    er.last = p;
    if (hits.size) {
      er.left = er.left.filter((_, i) => !hits.has(i));
      setHist((h) => ({ ...h, present: er.left }));
    }
  };

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pan = panning.current;
    if (pan && pan.id === e.pointerId) {
      pan.scroller.scrollBy(0, pan.y - e.clientY);
      pan.y = e.clientY;
      return;
    }
    const p = pointAt(e);
    const er = erasing.current;
    if (er && er.id === e.pointerId) {
      sweep(er, p);
      return;
    }
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    const events = 'getCoalescedEvents' in e.nativeEvent ? e.nativeEvent.getCoalescedEvents() : [];
    let pts = d.stroke.points;
    for (const ce of events.length ? events : [e.nativeEvent]) {
      const r = box.current!.getBoundingClientRect();
      pts = addPoint(pts, [ce.clientX - r.left, ce.clientY - r.top]);
    }
    if (pts !== d.stroke.points) {
      d.stroke = { ...d.stroke, points: pts };
      setLive(d.stroke);
    }
  };

  const onUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (panning.current?.id === e.pointerId) {
      panning.current = null;
      return;
    }
    const er = erasing.current;
    if (er && er.id === e.pointerId) {
      sweep(er, pointAt(e));
      erasing.current = null;
      // One undo step for the whole eraser drag.
      setHist((h) => commit({ past: h.past, present: er.start }, er.left === er.start ? er.start : er.left));
      return;
    }
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    drawing.current = null;
    setLive(null);
    // pointerup can carry a last move of its own (no pointermove before it): the stroke ends there.
    const stroke = { ...d.stroke, points: addPoint(d.stroke.points, pointAt(e)) };
    setHist((h) => commit(h, [...h.present, stroke]));
  };

  const onCancel = (e: React.PointerEvent<SVGSVGElement>) => {
    if (panning.current?.id === e.pointerId) {
      panning.current = null;
      return;
    }
    const er = erasing.current;
    if (er && er.id === e.pointerId) {
      erasing.current = null;
      setHist((h) => ({ ...h, present: er.start }));
      return;
    }
    if (drawing.current?.id === e.pointerId) {
      drawing.current = null;
      setLive(null);
    }
  };

  // Not during a stroke or an eraser drag: its end would put back what the undo took away.
  const doUndo = useCallback(() => {
    if (drawing.current || erasing.current) return;
    setHist(undoInk);
  }, []);
  const exportPdf = () => window.print();

  const pick = (c: string) => {
    setColor(c);
    if (tool === 'hand' || tool === 'eraser') setTool('pen');
  };

  const active = enabled && tool !== 'hand';
  const draw = (s: InkStroke, i: number | string) => (
    <path
      key={i}
      d={strokePath(s.points)}
      fill="none"
      stroke={s.color}
      strokeWidth={s.size}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={s.tool === 'highlighter' ? HIGHLIGHT_OPACITY : 1}
      style={s.tool === 'highlighter' ? { mixBlendMode: 'multiply' } : undefined}
    />
  );

  const hidden = hist.present.filter((s) => !inkFits(s, width, height)).length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <style>{PRINT_CSS + printFit(width)}</style>
      {hidden ? (
        <div data-testid="ink-hidden" role="status" style={{ fontSize: 14, color: '#6B7280' }}>
          มีลายมือ {hidden} เส้นที่เขียนตอนหน้าจอหรือเนื้อหาต่างจากนี้ (เช่น ตอนหมุนเครื่องอีกแนว หรือก่อนเปิดเฉลยในแบบทดสอบ) ทำให้หน้าเหมือนตอนเขียนเพื่อดูหรือแก้ไข
        </div>
      ) : null}
      {enabled ? (
        <Toolbar
          tool={tool}
          setTool={setTool}
          color={color}
          pick={pick}
          custom={custom}
          setCustom={(c) => {
            setCustom(c);
            pick(c);
          }}
          canUndo={hist.past.length > 0}
          undo={doUndo}
          exportPdf={exportPdf}
        />
      ) : null}
      <div ref={box} data-testid="ink-page" style={{ position: 'relative' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>{children}</div>
        <svg
          data-testid="ink-layer"
          width="100%"
          height="100%"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onCancel}
          style={{
            position: 'absolute',
            inset: 0,
            overflow: 'visible',
            pointerEvents: active ? 'auto' : 'none',
            // No browser panning on the layer while writing: after a pencil is seen, fingers scroll
            // the page through onMove (touch-action can't tell a pencil from a finger).
            touchAction: active ? 'none' : 'pan-y',
            cursor: active ? (tool === 'eraser' ? 'cell' : 'crosshair') : undefined,
          }}
        >
          {/* Only strokes drawn at this page width sit on their text (see inkFits); the others come
              back when the page is that wide again, e.g. the tablet turned back. */}
          {hist.present.map((s, i) => (inkFits(s, width, height) ? draw(s, i) : null))}
          {live ? draw(live, 'live') : null}
        </svg>
        <div
          data-ink-mark
          aria-hidden
          style={{
            display: 'none',
            position: 'fixed',
            bottom: 8,
            right: 12,
            fontSize: 11,
            color: '#9CA3AF',
          }}
        >
          BeeReady
        </div>
      </div>
    </div>
  );
}

const TOOLS: { id: InkTool; label: string; icon: string }[] = [
  { id: 'hand', label: 'เลื่อนหน้า', icon: '✋' },
  { id: 'pen', label: 'ปากกา', icon: '✎' },
  { id: 'highlighter', label: 'ไฮไลต์', icon: '▮' },
  { id: 'eraser', label: 'ยางลบ', icon: '⌫' },
];

function Toolbar(props: {
  tool: InkTool;
  setTool: (t: InkTool) => void;
  color: string;
  pick: (c: string) => void;
  custom: string | null;
  setCustom: (c: string) => void;
  canUndo: boolean;
  undo: () => void;
  exportPdf: () => void;
}) {
  const btn = (on: boolean): React.CSSProperties => ({
    minWidth: 44,
    height: 44,
    borderRadius: 12,
    border: '1px solid ' + (on ? '#111827' : '#E5E7EB'),
    background: on ? '#111827' : '#FFFFFF',
    color: on ? '#FFFFFF' : '#111827',
    fontSize: 18,
    cursor: 'pointer',
  });
  const dot = (c: string, on: boolean): React.CSSProperties => ({
    width: 32,
    height: 32,
    borderRadius: 16,
    background: c,
    border: on ? '3px solid #FFFFFF' : '1px solid #E5E7EB',
    boxShadow: on ? '0 0 0 2px #111827' : undefined,
    cursor: 'pointer',
  });
  return (
    <div
      data-ink-toolbar
      data-testid="ink-toolbar"
      role="toolbar"
      aria-label="เครื่องมือเขียน"
      style={{
        position: 'sticky',
        top: 8,
        zIndex: 5,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 8,
        padding: 8,
        borderRadius: 16,
        border: '1px solid #E5E7EB',
        background: '#FFFFFF',
        alignSelf: 'flex-start',
      }}
    >
      {TOOLS.map((t) => (
        <button
          key={t.id}
          type="button"
          aria-label={t.label}
          title={t.label}
          aria-pressed={props.tool === t.id}
          data-testid={`ink-${t.id}`}
          onClick={() => props.setTool(t.id)}
          style={btn(props.tool === t.id)}
        >
          {t.icon}
        </button>
      ))}
      <span style={{ width: 1, height: 28, background: '#E5E7EB' }} />
      {INK_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={`สี ${c}`}
          data-testid={`ink-color-${c.slice(1)}`}
          onClick={() => props.pick(c)}
          style={dot(c, props.color === c)}
        />
      ))}
      <label
        title="เลือกสีอื่น"
        style={{
          ...dot(props.custom ?? '#FFFFFF', props.custom !== null && props.color === props.custom),
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 18,
          color: '#111827',
          position: 'relative',
        }}
      >
        {props.custom ? '' : '+'}
        <input
          type="color"
          aria-label="เลือกสีอื่น"
          data-testid="ink-color-custom"
          value={props.custom ?? '#7C3AED'}
          onChange={(e) => isInkColor(e.target.value) && props.setCustom(e.target.value)}
          style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
        />
      </label>
      <span style={{ width: 1, height: 28, background: '#E5E7EB' }} />
      <button
        type="button"
        aria-label="ย้อนกลับ"
        title="ย้อนกลับ"
        data-testid="ink-undo"
        disabled={!props.canUndo}
        onClick={props.undo}
        style={{ ...btn(false), opacity: props.canUndo ? 1 : 0.4 }}
      >
        ↶
      </button>
      <button
        type="button"
        aria-label="ส่งออกเป็น PDF"
        title="ส่งออกเป็น PDF"
        data-testid="ink-export"
        onClick={props.exportPdf}
        style={btn(false)}
      >
        ⤓
      </button>
    </div>
  );
}

/** The element that scrolls the page around `el`: the nearest scrollable ancestor, else the document. */
function scrollerOf(el: Element): Element {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return n;
  }
  return document.scrollingElement ?? document.documentElement;
}
