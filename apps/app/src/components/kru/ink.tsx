import {
  HIGHLIGHT_OPACITY,
  INK_PALETTE,
  INK_WIDTHS,
  type InkDoc,
  type InkFont,
  type InkHistory,
  type InkPage,
  type InkPenStyle,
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
import { Canvas, ImageFormat, Path, Skia, type SkPath, matchFont, useCanvasRef } from '@shopify/react-native-skia';
import { type ReactNode, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  type LayoutChangeEvent,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  type PanGestureBeginEvent,
  PointerType,
  usePanGesture,
} from 'react-native-gesture-handler';

import { STICKERS, type StickerName } from '@/components/bee/stickers';
import { showToast } from '@/lib/kru-toast';
import { readNativeItem, removeNativeItem, removeNativeKeysByPrefix, writeNativeItem } from '@/lib/native-storage';
import { KRU_INK_PREFIX, kruWritesBlocked, onAccountDeleted, onKruWritesChange, wasDeleted } from '@/lib/store';

/**
 * Native iPad & phone ink layer backed by @shopify/react-native-skia and
 * react-native-gesture-handler (with Apple Pencil pressure/tilt and palm rejection).
 *
 * - iPad / tablets (shortest or current width >= 700 px): full-page paper overlay matching
 *   ink.web.tsx coordinates so strokes round-trip cleanly with the web layer via InkDoc v1.
 * - Phones (< 700 px): light notes mode — a compact floating button opens a dedicated Skia
 *   scratchpad sheet so the lesson stays legible while learners jot quick notes.
 * - Palm rejection: once PointerType.STYLUS is detected on the canvas, finger touches stop
 *   drawing so fingers scroll naturally while the stylus draws.
 * - Persistence: saves strictly in the shared InkDoc v1 format ({ v: 1, strokes, items? })
 *   under `${KRU_INK_PREFIX}${userId}.${lessonId}` on demand via native-storage (AsyncStorage
 *   on native with its own in-memory fallback on stock Hermes). Respects account deletion hooks.
 */

const C = {
  cocoa: '#4A2C1C',
  sky: '#D6EFFC',
  honey: '#FFC93C',
  line: '#E6D8CC',
  ink: '#2B1A10',
  paper: '#FAF7F2',
  muted: '#6B7280',
  white: '#FFFFFF',
} as const;

type NativeTool = 'hand' | 'pen' | 'eraser';
type PenStyle = InkPenStyle | 'highlighter';

const EMPTY_PAGE: InkPage = { strokes: [], items: [] };
const TABLET_MIN_WIDTH = 700;
const STICKER_PX = 96;
const TEXT_PX = 18;
const MAX_STROKE_SIZE = 64;
const MIN_STROKE_SIZE = 0.5;
const INK_SAVE_DEBOUNCE_MS = 380;

const storageKeyOf = (userId: string, lessonId: string) => `${KRU_INK_PREFIX}${userId}.${lessonId}`;

/** Cache compiled Skia paths per immutable committed stroke so redraws never re-parse SVG strings. */
const skiaPathCache = new WeakMap<InkStroke, SkPath | null>();

function getSkiaPath(stroke: InkStroke): SkPath | null {
  if (skiaPathCache.has(stroke)) return skiaPathCache.get(stroke) ?? null;
  const d = strokePath(stroke.points);
  if (!d) {
    skiaPathCache.set(stroke, null);
    return null;
  }
  const parsed = Skia.Path.MakeFromSVGString(d);
  skiaPathCache.set(stroke, parsed);
  return parsed;
}

async function readStoredInk(storageKey: string): Promise<InkPage> {
  try {
    const raw = await readNativeItem(storageKey);
    if (!raw) return EMPTY_PAGE;
    const doc = parseInk(JSON.parse(raw));
    return { strokes: doc.strokes, items: doc.items ?? [] };
  } catch {
    return EMPTY_PAGE;
  }
}

async function writeStoredInk(storageKey: string, page: InkPage): Promise<boolean> {
  const payload: InkDoc = {
    v: 1,
    strokes: page.strokes,
    ...(page.items.length ? { items: page.items } : {}),
  };
  const hasContent = page.strokes.length > 0 || page.items.length > 0;
  try {
    if (hasContent) {
      await writeNativeItem(storageKey, JSON.stringify(payload));
    } else {
      await removeNativeItem(storageKey);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes effective stroke width from base size and Apple Pencil pressure/tilt samples.
 * Output is clamped to [0.5, 64] so committed strokes always satisfy parseInk().
 */
function stylusStrokeSize(baseSize: number, style: PenStyle, stylus?: Partial<PanGestureBeginEvent['stylusData']> | null): number {
  if (!stylus) return clampSize(baseSize);
  let factor = 1;
  if (typeof stylus.pressure === 'number' && Number.isFinite(stylus.pressure) && stylus.pressure > 0) {
    const p = Math.min(1.4, Math.max(0.1, stylus.pressure));
    factor *= style === 'highlighter' ? 0.85 + p * 0.25 : 0.65 + p * 0.65;
  }
  if (typeof stylus.altitudeAngle === 'number' && Number.isFinite(stylus.altitudeAngle)) {
    const upright = Math.PI / 2;
    const tilt = Math.min(1, Math.max(0, 1 - stylus.altitudeAngle / upright));
    if (style === 'highlighter') factor *= 1 + tilt * 0.6;
    else if (style === 'pencil') factor *= 1 + tilt * 0.45;
    else factor *= 1 + tilt * 0.15;
  }
  return clampSize(Math.round(baseSize * factor * 10) / 10);
}

function clampSize(n: number): number {
  return Math.min(MAX_STROKE_SIZE, Math.max(MIN_STROKE_SIZE, n));
}

function strokeOpacity(s: InkStroke): number {
  if (s.tool === 'highlighter') return HIGHLIGHT_OPACITY;
  if (s.style === 'pencil') return PENCIL_OPACITY;
  return 1;
}

const PEN_STYLES: { id: PenStyle; label: string }[] = [
  { id: 'pen', label: 'ปากกา' },
  { id: 'pencil', label: 'ดินสอ' },
  { id: 'marker', label: 'เมจิก' },
  { id: 'highlighter', label: 'ไฮไลต์' },
];

const QUICK_COLORS = INK_PALETTE.slice(0, 5);
const FONT_FAMILY_MAP: Record<InkFont, string> = {
  sarabun: 'Sarabun',
  grotesk: 'SpaceGrotesk',
  noto: 'NotoSansThai',
};

export interface LessonInkProps {
  userId: string;
  lessonId: string;
  title?: string;
  writing: boolean;
  onWritingChange: (on: boolean) => void;
  /** Free-trial learners: export stays visible but greyed out. */
  exportLocked?: boolean;
  children: ReactNode;
}

export function LessonInk({ userId, lessonId, title, writing, onWritingChange, exportLocked, children }: LessonInkProps) {
  const { width: windowWidth } = useWindowDimensions();
  const isTablet = windowWidth >= TABLET_MIN_WIDTH;
  const storageKey = storageKeyOf(userId, lessonId);

  const [tool, setTool] = useState<NativeTool>('pen');
  const [penStyle, setPenStyle] = useState<PenStyle>('pen');
  const [sizeStep, setSizeStep] = useState(2);
  const [color, setColor] = useState<string>(INK_PALETTE[0]);
  const [showPalette, setShowPalette] = useState(false);
  const [showPens, setShowPens] = useState(false);
  const [hist, setHist] = useState<InkHistory<InkPage>>({ past: [], present: EMPTY_PAGE });
  const [live, setLive] = useState<InkStroke | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [writeCheck, setWriteCheck] = useState(0);

  const canvasRef = useCanvasRef();
  const penSeen = useRef(false);
  const warned = useRef(false);
  const withheld = useRef(false);
  const drawingRef = useRef<{ stroke: InkStroke; sizeSum: number; sizeCount: number; baseSize: number } | null>(null);
  const erasingRef = useRef<{ last: InkPoint; start: InkStroke[]; left: InkStroke[] } | null>(null);
  const page = hist.present;

  // Keep latest values in refs for gesture callbacks without tearing down the handler mid-stroke.
  const toolRef = useRef(tool);
  const penStyleRef = useRef(penStyle);
  const sizeStepRef = useRef(sizeStep);
  const colorRef = useRef(color);
  const pageRef = useRef(page);
  const sizeRef = useRef(canvasSize);
  const isTabletRef = useRef(isTablet);
  toolRef.current = tool;
  penStyleRef.current = penStyle;
  sizeStepRef.current = sizeStep;
  colorRef.current = color;
  pageRef.current = page;
  sizeRef.current = canvasSize;
  isTabletRef.current = isTablet;

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{ storageKey: string; page: InkPage; userId: string } | null>(null);
  const skipSaveRef = useRef(false);

  const flushInkSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const target = pendingSaveRef.current;
    if (!target) return;
    pendingSaveRef.current = null;
    if (kruWritesBlocked(target.userId)) return;
    void writeStoredInk(target.storageKey, target.page).then((ok) => {
      if (!ok && !warned.current) {
        warned.current = true;
        showToast('บันทึกลายมือไว้ในเครื่องนี้ไม่ได้ ลายมือจะหายเมื่อปิดหน้านี้', 'error');
      }
    });
  }, []);

  useEffect(() => () => flushInkSave(), [flushInkSave]);

  useEffect(() => {
    flushInkSave();
    let cancelled = false;
    setLoadedFor(null);
    void readStoredInk(storageKey).then((loadedPage) => {
      if (cancelled || wasDeleted(userId)) return;
      skipSaveRef.current = true;
      setHist({ past: [], present: loadedPage });
      setLoadedFor(storageKey);
    });
    return () => {
      cancelled = true;
    };
  }, [storageKey, userId, flushInkSave]);

  // Account deletion safety (matches ink.web.tsx).
  useEffect(
    () =>
      onAccountDeleted(() => {
        if (!wasDeleted(userId)) return;
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        pendingSaveRef.current = null;
        void removeNativeKeysByPrefix(`${KRU_INK_PREFIX}${userId}.`).catch(() => undefined);
        setHist({ past: [], present: EMPTY_PAGE });
        setLive(null);
        drawingRef.current = null;
        erasingRef.current = null;
      }),
    [userId],
  );

  useEffect(
    () =>
      onKruWritesChange(() => {
        if (withheld.current) setWriteCheck((n) => n + 1);
      }),
    [],
  );

  useEffect(() => {
    if (loadedFor !== storageKey) return;
    if (skipSaveRef.current) {
      skipSaveRef.current = false;
      return;
    }
    if (kruWritesBlocked(userId)) {
      withheld.current = true;
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingSaveRef.current = null;
      return;
    }
    withheld.current = false;
    pendingSaveRef.current = { storageKey, page, userId };
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flushInkSave, INK_SAVE_DEBOUNCE_MS);
  }, [page, storageKey, loadedFor, userId, writeCheck, flushInkSave]);

  const setStrokes = useCallback((strokes: InkStroke[]) => {
    setHist((h) => ({ ...h, present: { ...h.present, strokes } }));
  }, []);

  const canDrawWithPointer = useCallback((pointerType: PointerType) => {
    if (toolRef.current === 'hand') return false;
    if (pointerType === PointerType.STYLUS) {
      penSeen.current = true;
      return true;
    }
    // Palm rejection: on iPad/tablet once Apple Pencil has been seen, fingers scroll only.
    if (isTabletRef.current && penSeen.current && pointerType === PointerType.TOUCH) {
      return false;
    }
    // On phones, if a stylus is ever used, also keep fingers from creating stray marks.
    if (!isTabletRef.current && penSeen.current && pointerType === PointerType.TOUCH) {
      return false;
    }
    return true;
  }, []);

  const sweepErase = useCallback(
    (er: NonNullable<typeof erasingRef.current>, p: InkPoint) => {
      const { width, height } = sizeRef.current;
      const hits = new Set(eraseSweep(er.left, er.last, p, width, undefined, height));
      er.last = p;
      if (hits.size) {
        er.left = er.left.filter((_, i) => !hits.has(i));
        setStrokes(er.left);
      }
    },
    [setStrokes],
  );

  const inkGesture = usePanGesture({
    runOnJS: true,
    enabled: writing && tool !== 'hand',
    minDistance: 0,
    minPointers: 1,
    maxPointers: 1,
    onBegin: (e) => {
      if (!canDrawWithPointer(e.pointerType)) return;
      if (drawingRef.current || erasingRef.current) return;
      const p: InkPoint = [Math.round(e.x * 10) / 10, Math.round(e.y * 10) / 10];
      const { width, height } = sizeRef.current;
      if (toolRef.current === 'eraser') {
        const current = pageRef.current.strokes;
        const hits = new Set(eraseHits(current, p, width, undefined, height));
        erasingRef.current = {
          last: p,
          start: current,
          left: hits.size ? current.filter((_, i) => !hits.has(i)) : current,
        };
        setStrokes(erasingRef.current.left);
        return;
      }
      const style = penStyleRef.current;
      const hl = style === 'highlighter';
      const baseSize = INK_WIDTHS[style][sizeStepRef.current - 1];
      const initialSize = e.pointerType === PointerType.STYLUS ? stylusStrokeSize(baseSize, style, e.stylusData) : baseSize;
      const stroke: InkStroke = {
        tool: hl ? 'highlighter' : 'pen',
        ...(hl || style === 'pen' ? {} : { style }),
        color: colorRef.current,
        size: initialSize,
        w: width || 1,
        ...(height ? { h: height } : {}),
        points: [p],
      };
      drawingRef.current = { stroke, sizeSum: initialSize, sizeCount: 1, baseSize };
      setLive(stroke);
    },
    onUpdate: (e) => {
      const p: InkPoint = [e.x, e.y];
      const er = erasingRef.current;
      if (er) {
        sweepErase(er, p);
        return;
      }
      const d = drawingRef.current;
      if (!d) return;
      const pts = addPoint(d.stroke.points, p);
      let nextSize = d.stroke.size;
      if (e.pointerType === PointerType.STYLUS) {
        const style: PenStyle = d.stroke.tool === 'highlighter' ? 'highlighter' : (d.stroke.style ?? 'pen');
        const sampled = stylusStrokeSize(d.baseSize, style, e.stylusData);
        d.sizeSum += sampled;
        d.sizeCount += 1;
        const avg = d.sizeSum / d.sizeCount;
        nextSize = clampSize(Math.round(avg * 10) / 10);
      }
      if (pts !== d.stroke.points || nextSize !== d.stroke.size) {
        d.stroke = { ...d.stroke, size: nextSize, points: pts };
        setLive(d.stroke);
      }
    },
    onFinalize: (e) => {
      const p: InkPoint = [e.x, e.y];
      const er = erasingRef.current;
      if (er) {
        sweepErase(er, p);
        erasingRef.current = null;
        setHist((h) => {
          const start = { ...h.present, strokes: er.start };
          return commit({ ...h, present: start }, er.left === er.start ? start : { ...h.present, strokes: er.left });
        });
        return;
      }
      const d = drawingRef.current;
      if (!d) return;
      drawingRef.current = null;
      setLive(null);
      const finalPoints = addPoint(d.stroke.points, p);
      const stroke: InkStroke = { ...d.stroke, points: finalPoints };
      setHist((h) => commit(h, { ...h.present, strokes: [...h.present.strokes, stroke] }));
    },
  });

  const doUndo = useCallback(() => {
    if (drawingRef.current || erasingRef.current) return;
    setHist(undoInk);
  }, []);

  const doRedo = useCallback(() => {
    if (drawingRef.current || erasingRef.current) return;
    setHist(redoInk);
  }, []);

  const onCanvasLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    const w = Math.round(width);
    const h = Math.round(height);
    setCanvasSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
  }, []);

  const exportWatermarkedSnapshot = useCallback(async () => {
    const ref = canvasRef.current;
    if (!ref) {
      showToast('ยังไม่มีภาพให้ส่งออก', 'error');
      return;
    }
    let snapshot: ReturnType<typeof ref.makeImageSnapshot> | null = null;
    let surface: ReturnType<typeof Skia.Surface.Make> | null = null;
    let outSnapshot: ReturnType<typeof ref.makeImageSnapshot> | null = null;
    try {
      snapshot = ref.makeImageSnapshot();
      const w = snapshot.width();
      const h = snapshot.height();
      let pngBase64: string;

      surface = Skia.Surface.Make(w, h);
      if (surface) {
        const c = surface.getCanvas();
        const bgPaint = Skia.Paint();
        bgPaint.setColor(Skia.Color(C.paper));
        c.drawRect(Skia.XYWHRect(0, 0, w, h), bgPaint);
        c.drawImage(snapshot, 0, 0);

        const markText = title ? `BeeReady · ${title}` : 'BeeReady';
        const fontSize = Math.max(14, Math.round(Math.min(w, h) * 0.022));
        const font = matchFont({
          fontFamily: Platform.select({ ios: 'Helvetica', android: 'sans-serif', default: 'sans-serif' }),
          fontSize,
        });
        const textPaint = Skia.Paint();
        textPaint.setColor(Skia.Color(C.muted));
        textPaint.setAlphaf(0.75);
        const textWidth = font.measureText(markText).width;
        const pad = Math.max(12, Math.round(fontSize * 0.9));
        c.drawText(markText, Math.max(pad, w - textWidth - pad), h - pad, textPaint, font);
        surface.flush();
        outSnapshot = surface.makeImageSnapshot();
        pngBase64 = outSnapshot.encodeToBase64(ImageFormat.PNG, 100);
      } else {
        pngBase64 = snapshot.encodeToBase64(ImageFormat.PNG, 100);
      }

      const dataUri = `data:image/png;base64,${pngBase64}`;
      await Share.share({
        title: title ? `BeeReady — ${title}` : 'BeeReady Notes',
        message: title ? `โน้ตบทเรียน ${title} (BeeReady)` : 'โน้ตบทเรียน (BeeReady)',
        url: Platform.OS === 'ios' ? dataUri : undefined,
      });
      if (Platform.OS === 'ios') {
        showToast('ส่งออกภาพพร้อมลายน้ำ BeeReady แล้ว', 'done');
      }
    } catch {
      showToast('ส่งออกภาพไม่สำเร็จ ลองอีกครั้ง', 'error');
    } finally {
      outSnapshot?.dispose?.();
      surface?.dispose?.();
      snapshot?.dispose?.();
    }
  }, [canvasRef, title]);

  const exitWriting = useCallback(() => {
    setShowPalette(false);
    setShowPens(false);
    flushInkSave();
    onWritingChange(false);
    showToast('บันทึกแล้ว');
  }, [onWritingChange, flushInkSave]);

  const visibleStrokes = useMemo(
    () => page.strokes.filter((s) => inkFits(s, canvasSize.width, canvasSize.height)),
    [page.strokes, canvasSize.width, canvasSize.height],
  );
  const visibleItems = useMemo(
    () => page.items.filter((it) => itemFits(it, canvasSize.width, canvasSize.height)),
    [page.items, canvasSize.width, canvasSize.height],
  );
  const hiddenCount = writing
    ? page.strokes.length - visibleStrokes.length + (page.items.length - visibleItems.length)
    : 0;

  const renderCanvas = (showLinedPaper: boolean) => (
    <GestureDetector gesture={inkGesture}>
      <View
        testID="ink-layer"
        onLayout={onCanvasLayout}
        pointerEvents={tool === 'hand' ? 'none' : 'auto'}
        style={showLinedPaper ? styles.phoneCanvasBox : StyleSheet.absoluteFill}
      >
        <Canvas ref={canvasRef} style={StyleSheet.absoluteFill} pointerEvents="none">
          {showLinedPaper
            ? Array.from({ length: Math.floor(Math.max(canvasSize.height, 420) / 36) }, (_, idx) => (
                <Path
                  key={`line-${idx}`}
                  path={`M0 ${(idx + 1) * 36} L${Math.max(canvasSize.width, 400)} ${(idx + 1) * 36}`}
                  style="stroke"
                  strokeWidth={1}
                  color={C.line}
                  opacity={0.7}
                />
              ))
            : null}
          <CommittedSkiaStrokes strokes={visibleStrokes} />
          {live ? (
            <Path
              path={strokePath(live.points)}
              style="stroke"
              strokeWidth={live.size}
              strokeCap="round"
              strokeJoin="round"
              color={live.color}
              opacity={strokeOpacity(live)}
              blendMode={live.tool === 'highlighter' ? 'multiply' : 'srcOver'}
            />
          ) : null}
        </Canvas>
        {!showLinedPaper
          ? visibleItems.map((it) =>
              it.kind === 'sticker' ? (
                STICKERS[it.sticker as StickerName] ? (
                  <View
                    key={it.id}
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: it.x,
                      top: it.y,
                      width: STICKER_PX * it.scale,
                      height: STICKER_PX * it.scale,
                    }}
                  >
                    <Image
                      source={STICKERS[it.sticker as StickerName].src}
                      style={{ width: STICKER_PX * it.scale, height: STICKER_PX * it.scale }}
                      resizeMode="contain"
                    />
                  </View>
                ) : null
              ) : (
                <Text
                  key={it.id}
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: it.x,
                    top: it.y,
                    maxWidth: 420 * Math.max(1, it.scale),
                    color: it.color,
                    fontFamily: FONT_FAMILY_MAP[it.font],
                    fontWeight: it.bold ? '700' : '400',
                    textDecorationLine: it.underline ? 'underline' : 'none',
                    fontSize: TEXT_PX * it.scale,
                  }}
                >
                  {it.text}
                </Text>
              ),
            )
          : null}
      </View>
    </GestureDetector>
  );

  const renderToolbar = () => (
    <View testID="ink-toolbar" style={styles.toolbarWrap}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.toolbar}>
        <Pressable
          accessibilityLabel="เลื่อนหน้า"
          testID="ink-hand"
          onPress={() => {
            setTool('hand');
            setShowPens(false);
            setShowPalette(false);
          }}
          style={[styles.toolBtn, tool === 'hand' && styles.toolBtnActive]}
        >
          <Text style={[styles.toolLabel, tool === 'hand' && styles.toolLabelActive]}>เลื่อน</Text>
        </Pressable>

        <Pressable
          accessibilityLabel="ปากกา"
          testID="ink-pen"
          onPress={() => {
            if (tool === 'pen') setShowPens((v) => !v);
            else {
              setTool('pen');
              setShowPens(false);
            }
            setShowPalette(false);
          }}
          style={[styles.toolBtn, tool === 'pen' && styles.toolBtnActive]}
        >
          <Text style={[styles.toolLabel, tool === 'pen' && styles.toolLabelActive]}>
            {PEN_STYLES.find((p) => p.id === penStyle)?.label ?? 'ปากกา'}
          </Text>
        </Pressable>

        <Pressable
          accessibilityLabel="ยางลบ"
          testID="ink-eraser"
          onPress={() => {
            setTool('eraser');
            setShowPens(false);
            setShowPalette(false);
          }}
          style={[styles.toolBtn, tool === 'eraser' && styles.toolBtnActive]}
        >
          <Text style={[styles.toolLabel, tool === 'eraser' && styles.toolLabelActive]}>ยางลบ</Text>
        </Pressable>

        <View style={styles.sep} />

        {QUICK_COLORS.map((c) => (
          <Pressable
            key={c}
            accessibilityLabel={`สี ${c}`}
            testID={`ink-color-${c.slice(1)}`}
            onPress={() => {
              setColor(c);
              if (tool !== 'pen') setTool('pen');
            }}
            style={[
              styles.colorDot,
              { backgroundColor: c, borderColor: c.toUpperCase() === '#FFFFFF' ? C.line : 'transparent' },
              color === c && styles.colorDotActive,
            ]}
          />
        ))}

        <Pressable
          accessibilityLabel="สีเพิ่มเติม"
          testID="ink-color-more"
          onPress={() => {
            setShowPalette((v) => !v);
            setShowPens(false);
          }}
          style={[styles.toolBtn, showPalette && styles.toolBtnActive]}
        >
          <Text style={[styles.toolLabel, showPalette && styles.toolLabelActive]}>สีอื่น</Text>
        </Pressable>

        <View style={styles.sep} />

        <Pressable
          accessibilityLabel="ย้อนกลับ"
          testID="ink-undo"
          disabled={hist.past.length === 0}
          onPress={doUndo}
          style={[styles.toolBtn, hist.past.length === 0 && styles.disabled]}
        >
          <Text style={styles.toolLabel}>ย้อน</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="ทำซ้ำ"
          testID="ink-redo"
          disabled={(hist.future?.length ?? 0) === 0}
          onPress={doRedo}
          style={[styles.toolBtn, (hist.future?.length ?? 0) === 0 && styles.disabled]}
        >
          <Text style={styles.toolLabel}>ทำซ้ำ</Text>
        </Pressable>

        <Pressable
          accessibilityLabel="ส่งออกภาพพร้อมลายน้ำ"
          testID="ink-export"
          disabled={!!exportLocked}
          onPress={() => void exportWatermarkedSnapshot()}
          style={[styles.toolBtn, exportLocked && styles.disabled]}
        >
          <Text style={styles.toolLabel}>ส่งออก</Text>
        </Pressable>

        <Pressable accessibilityLabel="ออกและบันทึก" testID="ink-exit" onPress={exitWriting} style={styles.exitBtn}>
          <Text style={styles.exitLabel}>ออกและบันทึก</Text>
        </Pressable>
      </ScrollView>

      {showPens ? (
        <View testID="ink-pen-pop" style={styles.popup}>
          <View style={styles.popupRow}>
            {PEN_STYLES.map((s) => (
              <Pressable
                key={s.id}
                testID={`ink-style-${s.id}`}
                onPress={() => setPenStyle(s.id)}
                style={[styles.chip, penStyle === s.id && styles.chipActive]}
              >
                <Text style={styles.chipLabel}>{s.label}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.popupRow}>
            {[1, 2, 3, 4].map((step) => (
              <Pressable
                key={step}
                testID={`ink-size-${step}`}
                onPress={() => setSizeStep(step)}
                style={[styles.sizeBtn, sizeStep === step && styles.chipActive]}
              >
                <View
                  style={{
                    width: step * 3 + 3,
                    height: step * 3 + 3,
                    borderRadius: 999,
                    backgroundColor: C.ink,
                  }}
                />
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {showPalette ? (
        <View testID="ink-color-pop" style={styles.popup}>
          <View style={styles.paletteGrid}>
            {INK_PALETTE.map((c) => (
              <Pressable
                key={c}
                testID={`ink-palette-${c.slice(1)}`}
                onPress={() => {
                  setColor(c);
                  if (tool !== 'pen') setTool('pen');
                  setShowPalette(false);
                }}
                style={[
                  styles.colorDotLg,
                  { backgroundColor: c, borderColor: c.toUpperCase() === '#FFFFFF' ? C.line : 'transparent' },
                  color === c && styles.colorDotActive,
                ]}
              />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );

  const writeButton = !writing ? (
    <Pressable
      accessibilityLabel={isTablet ? 'เขียนบนบทเรียน' : 'จดโน้ต'}
      testID="ink-write"
      onPress={() => onWritingChange(true)}
      style={styles.writeFab}
    >
      <View style={styles.writeFabIcon}>
        <Image source={STICKERS['bee-hold-pencil'].src} style={{ width: 32, height: 32 }} resizeMode="contain" />
      </View>
      <Text style={styles.writeFabLabel}>{isTablet ? 'เขียนบนบทเรียน' : 'จดโน้ต'}</Text>
    </Pressable>
  ) : null;

  // Phone: light notes scratchpad sheet so lesson text remains easy to read.
  if (!isTablet) {
    return (
      <View style={styles.root}>
        <View style={styles.children}>{children}</View>
        {writeButton}
        <Modal visible={writing} animationType="slide" presentationStyle="pageSheet" onRequestClose={exitWriting}>
          <GestureHandlerRootView style={styles.phoneSheet}>
            <View style={styles.phoneHeader}>
              <Text style={styles.phoneTitle} numberOfLines={1}>
                {title ? `โน้ต: ${title}` : 'โน้ตบทเรียน'}
              </Text>
              <Text style={styles.phoneHint}>BeeReady</Text>
            </View>
            {renderToolbar()}
            <View style={styles.phonePaperWrap}>{renderCanvas(true)}</View>
          </GestureHandlerRootView>
        </Modal>
      </View>
    );
  }

  // iPad / tablet: full-page paper overlay matching ink.web.tsx.
  return (
    <GestureHandlerRootView style={styles.root}>
      {writing ? renderToolbar() : null}
      {hiddenCount > 0 ? (
        <Text testID="ink-hidden" style={styles.hiddenNotice}>
          มีลายมือ {hiddenCount} ชิ้นที่เขียนตอนหน้าจอหรือเนื้อหาต่างจากนี้ ทำให้หน้าเหมือนตอนเขียนเพื่อดูหรือแก้ไข
        </Text>
      ) : null}
      {writeButton}
      <View testID="ink-page" style={styles.page}>
        <View style={styles.children}>{children}</View>
        {writing ? renderCanvas(false) : null}
      </View>
    </GestureHandlerRootView>
  );
}

const CommittedSkiaStrokes = memo(function CommittedSkiaStrokes({
  strokes,
}: {
  strokes: readonly InkStroke[];
}) {
  return (
    <>
      {strokes.map((s, idx) => {
        const path = getSkiaPath(s);
        if (!path) return null;
        return (
          <Path
            key={`s-${idx}`}
            path={path}
            style="stroke"
            strokeWidth={s.size}
            strokeCap="round"
            strokeJoin="round"
            color={s.color}
            opacity={strokeOpacity(s)}
            blendMode={s.tool === 'highlighter' ? 'multiply' : 'srcOver'}
          />
        );
      })}
    </>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    gap: 24,
  },
  page: {
    position: 'relative',
  },
  children: {
    gap: 24,
  },
  hiddenNotice: {
    fontSize: 13,
    color: C.muted,
    paddingHorizontal: 8,
  },
  toolbarWrap: {
    zIndex: 30,
    gap: 8,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: C.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.line,
  },
  toolBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
  },
  toolBtnActive: {
    backgroundColor: C.cocoa,
    borderColor: C.cocoa,
  },
  toolLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: C.cocoa,
  },
  toolLabelActive: {
    color: C.white,
  },
  disabled: {
    opacity: 0.4,
  },
  sep: {
    width: 1,
    height: 24,
    backgroundColor: C.line,
    marginHorizontal: 2,
  },
  colorDot: {
    width: 24,
    height: 24,
    borderRadius: 999,
    borderWidth: 1,
  },
  colorDotLg: {
    width: 32,
    height: 32,
    borderRadius: 999,
    borderWidth: 1,
  },
  colorDotActive: {
    borderWidth: 3,
    borderColor: C.cocoa,
  },
  exitBtn: {
    backgroundColor: C.honey,
    borderWidth: 1,
    borderColor: C.cocoa,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  exitLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: C.cocoa,
  },
  popup: {
    backgroundColor: C.white,
    borderWidth: 1,
    borderColor: C.cocoa,
    borderRadius: 16,
    padding: 12,
    gap: 10,
  },
  popupRow: {
    flexDirection: 'row',
    gap: 8,
  },
  chip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
  },
  chipActive: {
    backgroundColor: C.sky,
    borderColor: C.cocoa,
  },
  chipLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: C.cocoa,
  },
  sizeBtn: {
    width: 38,
    height: 38,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.white,
  },
  paletteGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  writeFab: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.cocoa,
    borderRadius: 999,
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 16,
  },
  writeFabIcon: {
    width: 38,
    height: 38,
    borderRadius: 999,
    backgroundColor: C.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  writeFabLabel: {
    color: C.white,
    fontSize: 15,
    fontWeight: '700',
  },
  phoneSheet: {
    flex: 1,
    backgroundColor: C.paper,
    padding: 12,
    gap: 12,
  },
  phoneHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  phoneTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    color: C.cocoa,
  },
  phoneHint: {
    fontSize: 12,
    color: C.muted,
    marginLeft: 8,
  },
  phonePaperWrap: {
    flex: 1,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
    overflow: 'hidden',
  },
  phoneCanvasBox: {
    flex: 1,
  },
});
