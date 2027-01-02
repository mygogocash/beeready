import {
  HIGHLIGHT_OPACITY,
  INK_PALETTE,
  INK_WIDTHS,
  type InkFont,
  type InkHistory,
  type InkItem,
  type InkPage,
  type InkPoint,
  type InkStroke,
  PENCIL_OPACITY,
  addPoint,
  commit,
  eraseHits,
  eraseSweep,
  inkFits,
  itemFits,
  parseInk,
  redo as redoInk,
  strokePath,
  undo as undoInk,
} from '@beeready/shared';
import { type ReactNode, memo, useCallback, useEffect, useRef, useState } from 'react';

import type { StickerName } from '@/components/bee/stickers';
import { type PenStyle, PlacedItem, STICKER_PX, WriteButton, WriteToolbar, type WriteTool } from './ink-parts';

import { showToast } from '@/lib/kru-toast';
import { KRU_INK_PREFIX, kruWritesBlocked, onAccountDeleted, onKruWritesChange, wasDeleted } from '@/lib/store';

/**
 * iPad ink for the lesson page. The reading page shows a floating "write on the lesson" button;
 * it opens writing mode: the plain lesson (no site header, outline or print row) with blank margins
 * and the 3-part toolbar (timer · pen styles, eraser, typed notes, stickers, colours, undo/redo ·
 * save as PDF, share, print, exit and save). Handwriting, notes and stickers show only in writing
 * mode, where the page has the layout they were placed on. With an Apple Pencil, fingers keep
 * scrolling and only the pencil writes. Ink is kept on this device per learner and lesson (server sync comes
 * later), under a bee.* key, so clearing BeeReady from the device clears it too.
 *
 * The export leaves out the header and footer. Writing mode is offered on tablets (coarse pointer, 700px+ wide) or with ?ink=1;
 * desktop and phones get the plain page, as designed.
 */
const key = (userId: string, lessonId: string) => `${KRU_INK_PREFIX}${userId}.${lessonId}`;

const EMPTY_PAGE: InkPage = { strokes: [], items: [] };

function load(storageKey: string): InkPage {
  try {
    const doc = parseInk(JSON.parse(localStorage.getItem(storageKey) ?? 'null'));
    return { strokes: doc.strokes, items: doc.items ?? [] };
  } catch {
    return EMPTY_PAGE;
  }
}

const RECENT_KEY = 'bee.ink.recent';
const uid = () => Math.random().toString(36).slice(2, 10);

function wantsInk(): boolean {
  if (new URLSearchParams(window.location.search).get('ink') === '1') return true;
  return window.matchMedia('(pointer: coarse) and (min-width: 700px)').matches;
}

const PRINT_CSS = `
@media print {
  [data-ink-toolbar], [role="dialog"], [data-testid="kru-header"], [data-testid="kru-footer"], [data-testid="kru-toast"] { display: none !important; }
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

export function LessonInk({
  userId,
  lessonId,
  title,
  writing,
  onWritingChange,
  exportLocked,
  children,
}: {
  userId: string;
  lessonId: string;
  title?: string;
  writing: boolean;
  onWritingChange: (on: boolean) => void;
  exportLocked?: boolean;
  children: ReactNode;
}) {
  const storageKey = key(userId, lessonId);
  const [enabled, setEnabled] = useState(false);
  const [tool, setTool] = useState<WriteTool>('pen');
  const [penStyle, setPenStyle] = useState<PenStyle>('pen');
  const [sizeStep, setSizeStep] = useState(2);
  const [color, setColor] = useState<string>(INK_PALETTE[0]);
  const [recent, setRecent] = useState<string[]>([]);
  const [textStyle, setTextStyle] = useState<{ font: InkFont; bold: boolean; underline: boolean }>({ font: 'sarabun', bold: false, underline: false });
  const [editing, setEditing] = useState<string | null>(null);
  const [hist, setHist] = useState<InkHistory<InkPage>>({ past: [], present: EMPTY_PAGE });
  const [width, setWidth] = useState(0);
  // The content's height: strokes drawn at another height are not shown (see inkFits).
  const [height, setHeight] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const livePathRef = useRef<SVGPathElement | null>(null);
  const activeRect = useRef<DOMRect | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const penSeen = useRef(false);
  const warned = useRef(false);
  const drawing = useRef<{ id: number; stroke: InkStroke } | null>(null);
  const erasing = useRef<{ id: number; last: InkPoint; start: InkStroke[]; left: InkStroke[] } | null>(null);
  const page = hist.present;

  const applyLiveStroke = useCallback((s: InkStroke) => {
    const el = livePathRef.current;
    if (!el) return;
    el.setAttribute('d', strokePath(s.points));
    el.setAttribute('stroke', s.color);
    el.setAttribute('stroke-width', String(s.size));
    el.setAttribute('opacity', String(s.tool === 'highlighter' ? HIGHLIGHT_OPACITY : s.style === 'pencil' ? PENCIL_OPACITY : 1));
    el.style.mixBlendMode = s.tool === 'highlighter' ? 'multiply' : '';
    el.style.display = '';
  }, []);

  const clearLivePath = useCallback(() => {
    const el = livePathRef.current;
    if (!el) return;
    el.setAttribute('d', '');
    el.style.display = 'none';
  }, []);

  useEffect(() => {
    setEnabled(wantsInk());
    setHist({ past: [], present: load(storageKey) });
    setLoadedFor(storageKey);
  }, [storageKey]);

  useEffect(() => {
    try {
      const r = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
      if (Array.isArray(r)) setRecent(r.filter((c): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 5));
    } catch {
      // No recent colours yet.
    }
  }, []);

  // The tools follow the viewport: a split view widened past 700 px (or narrowed) turns them on
  // (or off) without a reload; ?ink=1 keeps them on.
  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse) and (min-width: 700px)');
    const on = () => setEnabled(wantsInk());
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);

  // Writing mode: only the lesson and the tools (no site header or footer), from the top.
  const isWriting = enabled && writing;
  useEffect(() => {
    if (!isWriting) return;
    document.body.classList.add('kru-writing');
    scrollerOf(box.current ?? document.body).scrollTo?.({ top: 0 });
    return () => document.body.classList.remove('kru-writing');
  }, [isWriting]);
  useEffect(() => {
    if (!enabled && writing) onWritingChange(false);
  }, [enabled, writing, onWritingChange]);

  // Printing: the paper's width could switch the lesson's own breakpoints (a column stacking under
  // another), moving the text from under the strokes. Read all geometry first, then apply styles
  // so printing never interleaves layout reads and writes.
  useEffect(() => {
    let frozen: { el: HTMLElement; style: string | null }[] = [];
    const before = () => {
      const root = box.current;
      if (!root) return;
      const plans: { el: HTMLElement; style: string | null; w: number; flex: boolean; flexDirection: string; flexWrap: string }[] = [];
      for (const el of [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]) {
        if (!(el instanceof HTMLElement) || el.closest('svg')) continue;
        const cs = getComputedStyle(el);
        plans.push({
          el,
          style: el.getAttribute('style'),
          w: el.getBoundingClientRect().width,
          flex: cs.display.includes('flex'),
          flexDirection: cs.flexDirection,
          flexWrap: cs.flexWrap,
        });
      }
      frozen = plans.map((p) => ({ el: p.el, style: p.style }));
      for (const p of plans) {
        p.el.style.width = `${p.w}px`;
        p.el.style.flexShrink = '0';
        if (p.flex) {
          p.el.style.flexDirection = p.flexDirection;
          p.el.style.flexWrap = p.flexWrap;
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
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushNextSave = useRef(false);
  const pendingSaveRef = useRef<{ storageKey: string; page: InkPage; userId: string } | null>(null);
  const persistInkNow = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const target = pendingSaveRef.current;
    if (!target) return;
    pendingSaveRef.current = null;
    if (kruWritesBlocked(target.userId)) return;
    try {
      if (target.page.strokes.length || target.page.items.length) {
        localStorage.setItem(
          target.storageKey,
          JSON.stringify({ v: 1, strokes: target.page.strokes, ...(target.page.items.length ? { items: target.page.items } : {}) }),
        );
      } else {
        localStorage.removeItem(target.storageKey);
      }
    } catch {
      // Storage full or blocked: the ink still works for this visit, but say it won't be kept.
      if (!warned.current) {
        warned.current = true;
        showToast('บันทึกลายมือไว้ในเครื่องนี้ไม่ได้ (พื้นที่เต็มหรือถูกปิดไว้) ลายมือจะหายเมื่อปิดหน้านี้ ส่งออกเป็น PDF เก็บไว้ก่อนได้', 'error');
      }
    }
  }, []);
  useEffect(() => () => persistInkNow(), [persistInkNow]);

  // A deletion of this learner, known in any tab: drop the handwriting on screen too (it can no
  // longer be printed from this tab), not only the stored copy.
  useEffect(
    () =>
      onAccountDeleted(() => {
        if (!wasDeleted(userId)) return;
        if (saveTimer.current) {
          clearTimeout(saveTimer.current);
          saveTimer.current = null;
        }
        pendingSaveRef.current = null;
        setHist({ past: [], present: EMPTY_PAGE });
        clearLivePath();
        activeRect.current = null;
        drawing.current = null;
        erasing.current = null;
      }),
    [userId, clearLivePath],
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
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      pendingSaveRef.current = null;
      return;
    }
    withheld.current = false;
    pendingSaveRef.current = { storageKey, page, userId };
    if (flushNextSave.current) {
      flushNextSave.current = false;
      persistInkNow();
      return;
    }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(persistInkNow, 300);
  }, [page, storageKey, loadedFor, userId, writeCheck, persistInkNow]);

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

  const pointAt = (e: { clientX: number; clientY: number }, rect?: DOMRect): InkPoint => {
    const r = rect ?? activeRect.current ?? box.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const setStrokes = (strokes: InkStroke[]) => setHist((h) => ({ ...h, present: { ...h.present, strokes } }));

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
    const r = box.current!.getBoundingClientRect();
    activeRect.current = r;
    const p = pointAt(e, r);
    if (tool === 'text') {
      activeRect.current = null;
      // A tap on the paper starts a new note there, in the chosen font and colour. No default
      // focus move: it would take the focus straight off the new note.
      e.preventDefault();
      if (editing) {
        (document.activeElement as HTMLElement | null)?.blur?.();
        return;
      }
      const item: InkItem = { kind: 'text', id: uid(), x: Math.round(p[0]), y: Math.round(p[1] - 14), w: width || 1, ...(height ? { h: height } : {}), scale: 1, text: '', color, ...textStyle };
      setHist((h) => ({ ...h, present: { ...h.present, items: [...h.present.items, item] } }));
      setEditing(item.id);
      return;
    }
    if (tool === 'sticker') {
      activeRect.current = null;
      return;
    }
    if (tool === 'eraser') {
      const hits = new Set(eraseHits(page.strokes, p, width, undefined, height));
      // No hit: the same array, so a drag that erases nothing adds no undo step.
      erasing.current = { id: e.pointerId, last: p, start: page.strokes, left: hits.size ? page.strokes.filter((_, i) => !hits.has(i)) : page.strokes };
      setStrokes(erasing.current.left);
      return;
    }
    const hl = penStyle === 'highlighter';
    const stroke: InkStroke = {
      tool: hl ? 'highlighter' : 'pen',
      ...(hl || penStyle === 'pen' ? {} : { style: penStyle }),
      color,
      size: INK_WIDTHS[penStyle][sizeStep - 1],
      w: width || 1,
      ...(height ? { h: height } : {}),
      points: [p],
    };
    drawing.current = { id: e.pointerId, stroke };
    applyLiveStroke(stroke);
  };

  // Erases what the eraser crossed since its last point (fast drags skip over strokes otherwise).
  const sweep = (er: NonNullable<typeof erasing.current>, p: InkPoint) => {
    const hits = new Set(eraseSweep(er.left, er.last, p, width, undefined, height));
    er.last = p;
    if (hits.size) {
      er.left = er.left.filter((_, i) => !hits.has(i));
      setStrokes(er.left);
    }
  };

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pan = panning.current;
    if (pan && pan.id === e.pointerId) {
      pan.scroller.scrollBy(0, pan.y - e.clientY);
      pan.y = e.clientY;
      return;
    }
    const er = erasing.current;
    const d = drawing.current;
    const isErasing = er && er.id === e.pointerId;
    const isDrawing = d && d.id === e.pointerId;
    if (!isErasing && !isDrawing) return;
    let r = activeRect.current;
    if (!r) {
      r = box.current!.getBoundingClientRect();
      activeRect.current = r;
    }
    if (isErasing) {
      sweep(er, pointAt(e, r));
      return;
    }
    const events = 'getCoalescedEvents' in e.nativeEvent ? e.nativeEvent.getCoalescedEvents() : [];
    let pts = d!.stroke.points;
    for (const ce of events.length ? events : [e.nativeEvent]) {
      pts = addPoint(pts, pointAt(ce, r));
    }
    if (pts !== d!.stroke.points) {
      d!.stroke = { ...d!.stroke, points: pts };
      livePathRef.current?.setAttribute('d', strokePath(pts));
    }
  };

  const onUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (panning.current?.id === e.pointerId) {
      panning.current = null;
      return;
    }
    const er = erasing.current;
    if (er && er.id === e.pointerId) {
      const r = activeRect.current ?? undefined;
      activeRect.current = null;
      sweep(er, pointAt(e, r));
      erasing.current = null;
      flushNextSave.current = true;
      // One undo step for the whole eraser drag.
      setHist((h) => {
        const start = { ...h.present, strokes: er.start };
        return commit({ ...h, present: start }, er.left === er.start ? start : { ...h.present, strokes: er.left });
      });
      return;
    }
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    const r = activeRect.current ?? undefined;
    activeRect.current = null;
    drawing.current = null;
    clearLivePath();
    flushNextSave.current = true;
    // pointerup can carry a last move of its own (no pointermove before it): the stroke ends there.
    const stroke = { ...d.stroke, points: addPoint(d.stroke.points, pointAt(e, r)) };
    setHist((h) => commit(h, { ...h.present, strokes: [...h.present.strokes, stroke] }));
  };

  const onCancel = (e: React.PointerEvent<SVGSVGElement>) => {
    if (panning.current?.id === e.pointerId) {
      panning.current = null;
      return;
    }
    const er = erasing.current;
    if (er && er.id === e.pointerId) {
      activeRect.current = null;
      erasing.current = null;
      setHist((h) => ({ ...h, present: { ...h.present, strokes: er.start } }));
      return;
    }
    if (drawing.current?.id === e.pointerId) {
      activeRect.current = null;
      drawing.current = null;
      clearLivePath();
    }
  };

  // Not during a stroke or an eraser drag: its end would put back what the undo took away.
  const doUndo = useCallback(() => {
    if (drawing.current || erasing.current) return;
    setEditing(null);
    setHist(undoInk);
  }, []);
  const doRedo = useCallback(() => {
    if (drawing.current || erasing.current) return;
    setEditing(null);
    setHist(redoInk);
  }, []);

  const pickColor = (c: string) => {
    setColor(c);
    if (tool === 'hand' || tool === 'eraser' || tool === 'sticker') setTool('pen');
    // A colour picked while typing colours that note too.
    if (editing) updateItem(editing, (it) => (it.kind === 'text' ? { ...it, color: c } : it));
    if (!(INK_PALETTE as readonly string[]).includes(c)) {
      const next = [c, ...recent.filter((r) => r !== c)].slice(0, 5);
      setRecent(next);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        // Recent colours are a nicety.
      }
    }
  };
  const updateItem = (id: string, f: (it: InkItem) => InkItem) =>
    setHist((h) => {
      const items = h.present.items.map((it) => (it.id === id ? f(it) : it));
      return commit(h, { ...h.present, items });
    });
  const setText = (p: { font?: InkFont; bold?: boolean; underline?: boolean }) => {
    setTextStyle((t) => ({ ...t, ...p }));
    if (editing) updateItem(editing, (it) => (it.kind === 'text' ? { ...it, ...p } : it));
  };
  const placeSticker = (name: StickerName) => {
    // In the right-hand margin, level with the middle of the screen; drag it from there.
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const midY = Math.max(0, window.innerHeight / 2 - r.top);
    const x = Math.max(0, Math.min(r.width - STICKER_PX, r.width - STICKER_PX - 24));
    const item: InkItem = { kind: 'sticker', id: uid(), x: Math.round(x), y: Math.round(midY - STICKER_PX / 2), w: width || 1, ...(height ? { h: height } : {}), scale: 1, sticker: name };
    setHist((h) => commit(h, { ...h.present, items: [...h.present.items, item] }));
    setTool('sticker');
  };
  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: title ?? 'BeeReady', url });
      else {
        await navigator.clipboard.writeText(url);
        showToast('คัดลอกลิงก์บทเรียนแล้ว');
      }
    } catch {
      // The learner closed the share sheet.
    }
  };
  const exit = () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    setEditing(null);
    persistInkNow();
    onWritingChange(false);
    showToast('บันทึกแล้ว');
  };

  const active = isWriting && tool !== 'hand';

  const hidden = isWriting ? page.strokes.filter((s) => !inkFits(s, width, height)).length + page.items.filter((it) => !itemFits(it, width, height)).length : 0;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <style>{PRINT_CSS + WRITING_CSS + printFit(width)}</style>
      {isWriting ? (
        <WriteToolbar
          tool={tool}
          setTool={(t) => {
            setTool(t);
            if (t !== 'text') (document.activeElement as HTMLElement | null)?.blur?.();
          }}
          penStyle={penStyle}
          setPenStyle={setPenStyle}
          sizeStep={sizeStep}
          setSizeStep={setSizeStep}
          color={color}
          pickColor={pickColor}
          recent={recent}
          font={textStyle.font}
          bold={textStyle.bold}
          underline={textStyle.underline}
          setText={setText}
          placeSticker={placeSticker}
          canUndo={hist.past.length > 0}
          canRedo={(hist.future?.length ?? 0) > 0}
          undo={doUndo}
          redo={doRedo}
          save={() => window.print()}
          share={() => void share()}
          print={() => window.print()}
          exportLocked={exportLocked}
          exit={exit}
          timerDone={() => showToast('หมดเวลาแล้ว')}
        />
      ) : null}
      {hidden ? (
        <div data-testid="ink-hidden" role="status" style={{ fontSize: 14, color: '#6B7280' }}>
          มีลายมือ {hidden} ชิ้นที่เขียนตอนหน้าจอหรือเนื้อหาต่างจากนี้ (เช่น ตอนหมุนเครื่องอีกแนว หรือก่อนเปิดเฉลยในแบบทดสอบ) ทำให้หน้าเหมือนตอนเขียนเพื่อดูหรือแก้ไข
        </div>
      ) : null}
      {enabled && !writing ? <WriteButton onPress={() => onWritingChange(true)} /> : null}
      <div ref={box} data-testid="ink-page" style={{ position: 'relative' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>{children}</div>
        {isWriting ? (
          <>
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
                cursor: active ? (tool === 'eraser' ? 'cell' : tool === 'text' ? 'text' : 'crosshair') : undefined,
              }}
            >
              {/* Only strokes drawn at this page width sit on their text (see inkFits); the others come
                  back when the page is that wide again, e.g. the tablet turned back. */}
              <CommittedStrokes strokes={page.strokes} width={width} height={height} />
              <path ref={livePathRef} fill="none" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'none' }} />
            </svg>
            <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
              {page.items.map((it) =>
                itemFits(it, width, height) ? (
                  <PlacedItem
                    key={it.id}
                    item={it}
                    tool={tool}
                    editing={editing === it.id}
                    onEdit={setEditing}
                    onChange={(next) => updateItem(it.id, () => next)}
                    onRemove={() => {
                      // A note that was never typed in leaves no undo step.
                      if (it.kind === 'text' && !it.text) setHist((h) => ({ ...h, present: { ...h.present, items: h.present.items.filter((x) => x.id !== it.id) } }));
                      else setHist((h) => commit(h, { ...h.present, items: h.present.items.filter((x) => x.id !== it.id) }));
                    }}
                  />
                ) : null,
              )}
            </div>
          </>
        ) : null}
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

/** Writing mode hides the site header and footer: the screen is the lesson and the tools. */
const WRITING_CSS = `
body.kru-writing [data-testid="kru-header"], body.kru-writing [data-testid="kru-footer"] { display: none !important; }
`;

/** The element that scrolls the page around `el`: the nearest scrollable ancestor, else the document. */
function scrollerOf(el: Element): Element {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return n;
  }
  return document.scrollingElement ?? document.documentElement;
}

const StrokePath = memo(function StrokePath({ s }: { s: InkStroke }) {
  return (
    <path
      d={strokePath(s.points)}
      fill="none"
      stroke={s.color}
      strokeWidth={s.size}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={s.tool === 'highlighter' ? HIGHLIGHT_OPACITY : s.style === 'pencil' ? PENCIL_OPACITY : 1}
      style={s.tool === 'highlighter' ? { mixBlendMode: 'multiply' } : undefined}
    />
  );
});

const CommittedStrokes = memo(function CommittedStrokes({
  strokes,
  width,
  height,
}: {
  strokes: InkStroke[];
  width: number;
  height: number;
}) {
  return (
    <>
      {strokes.map((s, i) => (inkFits(s, width, height) ? <StrokePath key={i} s={s} /> : null))}
    </>
  );
});
