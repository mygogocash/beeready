/**
 * Writing-mode pieces for the iPad lesson ink (web only, used by ink.web.tsx): the 3-part toolbar
 * (timer · writing tools · save/share/print and exit), its popups, the floating "write" button,
 * and the typed notes and stickers placed on the page. Plain DOM, styled with the Honey & Cocoa
 * colours.
 */
import { INK_FONTS, INK_PALETTE, ITEM_SCALE, type InkFont, type InkItem, isInkColor } from '@beeready/shared';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { Image, useWindowDimensions } from 'react-native';

import { STICKERS, type StickerName } from '@/components/bee/stickers';
import { TAB_BAR_GAP, TAB_BAR_HEIGHT, showTabBar } from '@/components/kru/tab-bar';

export const C = { cocoa: '#4A2C1C', sky: '#D6EFFC', honey: '#FFC93C', line: '#E6D8CC', ink: '#2B1A10', paper: '#FAF7F2' };

export type WriteTool = 'hand' | 'pen' | 'eraser' | 'text' | 'sticker';
export type PenStyle = 'pen' | 'pencil' | 'marker' | 'highlighter';
export type Popup = 'timer' | 'pen' | 'color' | 'text' | 'sticker' | null;

export const FONT_FAMILY: Record<InkFont, string> = {
  sarabun: 'Sarabun, sans-serif',
  grotesk: "SpaceGrotesk, 'Space Grotesk', Sarabun, sans-serif",
  noto: 'NotoSansThai, Sarabun, sans-serif',
};
const FONT_NAME: Record<InkFont, string> = { sarabun: 'Sarabun', grotesk: 'Space Grotesk', noto: 'Noto Sans Thai' };

/** Base sizes of placed items before their pinch zoom. */
export const TEXT_PX = 18;
export const STICKER_PX = 96;

const svg = (children: ReactNode, stroke = C.cocoa, size = 22) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);
const ICON: Record<'hand' | 'pen' | 'eraser' | 'text' | 'sticker' | 'undo' | 'redo' | 'save' | 'share' | 'print' | 'clock' | 'chev' | 'check', ReactNode> = {
  hand: (
    <>
      <path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8" />
      <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15" />
    </>
  ),
  pen: <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />,
  eraser: (
    <>
      <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
      <path d="M22 21H7" />
      <path d="m5 11 9 9" />
    </>
  ),
  text: (
    <>
      <path d="M4 7V4h16v3" />
      <path d="M9 20h6" />
      <path d="M12 4v16" />
    </>
  ),
  sticker: (
    <>
      <path d="M15.5 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z" />
      <path d="M15 3v6h6" />
      <path d="M8 13h.01M16 13h.01M10 16s.8 1 2 1 2-1 2-1" />
    </>
  ),
  undo: (
    <>
      <path d="M3 7v6h6" />
      <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
    </>
  ),
  redo: (
    <>
      <path d="M21 7v6h-6" />
      <path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7" />
    </>
  ),
  save: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
      <path d="M12 15V3" />
    </>
  ),
  share: (
    <>
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <path d="m16 6-4-4-4 4" />
      <path d="M12 2v13" />
    </>
  ),
  print: (
    <>
      <path d="M6 9V2h12v7" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2 2M10 2h4" />
    </>
  ),
  chev: <path d="m6 9 6 6 6-6" />,
  check: <path d="M20 6 9 17l-5-5" />,
};

const iconBtn = (on: boolean, disabled = false): CSSProperties => ({
  width: 42,
  height: 42,
  borderRadius: 13,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: on ? C.cocoa : '#fff',
  border: `1px solid ${on ? C.cocoa : C.line}`,
  opacity: disabled ? 0.4 : 1,
  cursor: disabled ? 'default' : 'pointer',
  padding: 0,
  flex: 'none',
});
const sep = <span style={{ width: 1, height: 30, background: C.line, margin: '0 4px', flex: 'none' }} />;
const dot = (c: string, on: boolean, size = 26): CSSProperties => ({
  width: size,
  height: size,
  borderRadius: '50%',
  background: c,
  border: c.toUpperCase() === '#FFFFFF' ? `1px solid ${C.line}` : 'none',
  boxShadow: on ? `0 0 0 3px #fff, 0 0 0 5px ${C.cocoa}` : 'none',
  cursor: 'pointer',
  padding: 0,
  flex: 'none',
});
const label = (t: string, top = 0) => <div style={{ fontWeight: 700, fontSize: 14, margin: `${top}px 0 8px` }}>{t}</div>;
const chip = (on: boolean): CSSProperties => ({
  flex: 1,
  textAlign: 'center',
  border: `1px solid ${on ? C.cocoa : C.line}`,
  background: on ? C.sky : '#fff',
  borderRadius: 14,
  padding: '8px 2px',
  cursor: 'pointer',
  color: C.cocoa,
  font: 'inherit',
});

/** A popup card under the toolbar, at `left` px from the toolbar's left edge. */
function Pop({ left, width, children, testID }: { left: number; width: number; children: ReactNode; testID: string }) {
  return (
    <div
      data-testid={testID}
      role="dialog"
      style={{
        position: 'absolute',
        top: 66,
        left,
        width,
        background: '#fff',
        border: `1px solid ${C.cocoa}`,
        borderRadius: 20,
        padding: 16,
        boxShadow: `0 6px 0 ${C.cocoa}`,
        zIndex: 40,
        whiteSpace: 'normal',
      }}
    >
      {children}
    </div>
  );
}

const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

/** Left part: a stopwatch (counts up) or a countdown from minutes the learner types. */
function Timer({ open, toggle, onDone }: { open: boolean; toggle: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<'up' | 'down'>('up');
  const [minutes, setMinutes] = useState('25');
  const [secs, setSecs] = useState(0);
  const [running, setRunning] = useState(false);
  const started = useRef<{ at: number; base: number } | null>(null);
  const total = Math.max(0, Math.min(600, Number.parseInt(minutes, 10) || 0)) * 60;

  useEffect(() => {
    if (!running) return;
    started.current = { at: Date.now(), base: secs };
    const id = setInterval(() => {
      const s = started.current!;
      const passed = Math.floor((Date.now() - s.at) / 1000);
      if (mode === 'up') setSecs(s.base + passed);
      else {
        const left = s.base - passed;
        if (left <= 0) {
          setSecs(0);
          setRunning(false);
          onDone();
        } else setSecs(left);
      }
    }, 250);
    return () => clearInterval(id);
    // Restarts only when it is started or stopped; secs is read once as the base.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, mode]);

  const pickMode = (m: 'up' | 'down') => {
    setRunning(false);
    setMode(m);
    setSecs(m === 'up' ? 0 : total);
  };
  const shown = mode === 'down' && !running && secs === 0 ? total : secs;
  return (
    <div style={{ position: 'relative', flex: 'none' }}>
      <button
        type="button"
        data-testid="ink-timer"
        aria-label="ตั้งเวลา"
        aria-expanded={open}
        onClick={toggle}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 10, background: C.sky, border: `1px solid ${C.cocoa}`, borderRadius: 999, padding: '7px 14px 7px 10px', color: C.cocoa, cursor: 'pointer', font: 'inherit' }}
      >
        {svg(ICON.clock, C.cocoa, 20)}
        <span data-testid="ink-timer-time" style={{ font: "700 20px SpaceGrotesk, 'Space Grotesk', monospace", letterSpacing: 1 }}>
          {fmt(shown)}
        </span>
        <span style={{ fontSize: 13 }}>{mode === 'up' ? 'จับเวลา' : 'นับถอยหลัง'}</span>
        {svg(ICON.chev, C.cocoa, 16)}
      </button>
      {open ? (
        <Pop left={0} width={270} testID="ink-timer-pop">
          {label('ตั้งเวลา')}
          {(
            [
              ['up', 'จับเวลา', 'นับขึ้นจาก 00:00'],
              ['down', 'นับถอยหลัง', 'ตั้งเวลาแล้วนับลง'],
            ] as const
          ).map(([m, a, b]) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              data-testid={`ink-timer-${m}`}
              onClick={() => pickMode(m)}
              style={{ display: 'flex', width: '100%', gap: 10, alignItems: 'center', padding: 10, borderRadius: 14, border: 'none', background: mode === m ? C.sky : 'transparent', color: C.cocoa, cursor: 'pointer', font: 'inherit', textAlign: 'left' }}
            >
              <span style={{ width: 18, height: 18, borderRadius: '50%', border: `2px solid ${C.cocoa}`, boxShadow: 'inset 0 0 0 3px #fff', background: mode === m ? C.cocoa : '#fff', flex: 'none' }} />
              <span>
                <b style={{ fontSize: 15, display: 'block' }}>{a}</b>
                <span style={{ fontSize: 13, opacity: 0.8 }}>{b}</span>
              </span>
            </button>
          ))}
          {mode === 'down' ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, fontSize: 15, fontWeight: 700 }}>
              <input
                inputMode="numeric"
                aria-label="นาที"
                data-testid="ink-timer-minutes"
                value={minutes}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, '').slice(0, 3);
                  setMinutes(v);
                  if (!running) setSecs(Math.min(600, Number.parseInt(v, 10) || 0) * 60);
                }}
                style={{ flex: 1, minWidth: 0, height: 40, border: `1.5px solid ${C.cocoa}`, borderRadius: 12, textAlign: 'center', font: "700 20px SpaceGrotesk, 'Space Grotesk', monospace", color: C.cocoa }}
              />
              นาที
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button
              type="button"
              data-testid="ink-timer-start"
              onClick={() => {
                if (!running && mode === 'down' && secs === 0) setSecs(total);
                if (mode === 'down' && total === 0 && secs === 0) return;
                setRunning((r) => !r);
              }}
              style={{ flex: 1, background: C.cocoa, color: '#fff', border: 'none', borderRadius: 999, padding: 10, fontWeight: 700, cursor: 'pointer', font: 'inherit' }}
            >
              {running ? '❚❚ หยุด' : '▶ เริ่ม'}
            </button>
            <button
              type="button"
              data-testid="ink-timer-reset"
              onClick={() => {
                setRunning(false);
                setSecs(mode === 'up' ? 0 : total);
              }}
              style={{ flex: 1, background: '#fff', color: C.cocoa, border: `1px solid ${C.cocoa}`, borderRadius: 999, padding: 10, fontWeight: 700, cursor: 'pointer', font: 'inherit' }}
            >
              รีเซ็ต
            </button>
          </div>
        </Pop>
      ) : null}
    </div>
  );
}

const PEN_STYLES: { id: PenStyle; th: string; w: number; o: number; c?: string }[] = [
  { id: 'pen', th: 'ปากกา', w: 3, o: 1 },
  { id: 'pencil', th: 'ดินสอ', w: 2, o: 0.6 },
  { id: 'marker', th: 'ปากกาเมจิก', w: 6, o: 1 },
  { id: 'highlighter', th: 'ไฮไลต์', w: 12, o: 0.35, c: C.honey },
];
const STICKER_GROUPS: { th: string; prefix: string | null }[] = [
  { th: 'ทั้งหมด', prefix: null },
  { th: 'น้องผึ้ง', prefix: 'bee-' },
  { th: 'รางวัล', prefix: 'reward-' },
  { th: 'ดอกไม้', prefix: 'flower-' },
  { th: 'ของใช้', prefix: 'prop-' },
];
const ALL_STICKERS = Object.keys(STICKERS) as StickerName[];

export interface ToolbarProps {
  tool: WriteTool;
  setTool: (t: WriteTool) => void;
  penStyle: PenStyle;
  setPenStyle: (s: PenStyle) => void;
  sizeStep: number;
  setSizeStep: (n: number) => void;
  color: string;
  pickColor: (c: string) => void;
  recent: string[];
  font: InkFont;
  bold: boolean;
  underline: boolean;
  setText: (p: { font?: InkFont; bold?: boolean; underline?: boolean }) => void;
  placeSticker: (name: StickerName) => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  save: () => void;
  share: () => void;
  print: () => void;
  /** Free-trial learners: save, share and print stay visible but greyed out. */
  exportLocked?: boolean;
  exit: () => void;
  timerDone: () => void;
}

/** The writing-mode toolbar: timer on the left, writing tools in the middle, file actions and exit on the right. */
export function WriteToolbar(p: ToolbarProps) {
  const [popup, setPopup] = useState<Popup>(null);
  const [group, setGroup] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  // iPad portrait: two rows, so every tool and the exit button stay on screen.
  const two = useWindowDimensions().width < 1100;
  const toggle = (k: Popup) => setPopup((o) => (o === k ? null : k));

  // A tap anywhere outside the toolbar closes its popup.
  useEffect(() => {
    if (!popup) return;
    const close = (e: PointerEvent) => {
      if (bar.current && !bar.current.contains(e.target as Node)) setPopup(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPopup(null);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [popup]);

  const toolBtn = (t: WriteTool, th: string, pop?: Popup) => (
    <button
      type="button"
      aria-label={th}
      title={th}
      aria-pressed={p.tool === t}
      data-testid={`ink-${t}`}
      onClick={() => {
        if (p.tool === t && pop) toggle(pop);
        else {
          p.setTool(t);
          setPopup(pop && t !== 'pen' ? pop : null);
        }
      }}
      style={iconBtn(p.tool === t)}
    >
      {svg(ICON[t], p.tool === t ? '#fff' : C.cocoa)}
    </button>
  );
  const action = (k: 'undo' | 'redo' | 'save' | 'share' | 'print', th: string, fn: () => void, disabled = false) => (
    <button type="button" aria-label={th} title={th} data-testid={`ink-${k}`} disabled={disabled} onClick={fn} style={iconBtn(false, disabled)}>
      {svg(ICON[k])}
    </button>
  );
  const quick = INK_PALETTE.slice(0, 4);
  const stickers = ALL_STICKERS.filter((n) => !STICKER_GROUPS[group].prefix || n.startsWith(STICKER_GROUPS[group].prefix!));

  return (
    <div
      ref={bar}
      data-ink-toolbar
      data-testid="ink-toolbar"
      role="toolbar"
      aria-label="เครื่องมือเขียน"
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 30,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: two ? 'wrap' : 'nowrap',
        gap: 10,
        whiteSpace: 'nowrap',
        background: '#fff',
        border: `1px solid ${C.line}`,
        borderRadius: 22,
        padding: '8px 10px',
        // White behind the gap above the bar, so the page never shows through while scrolling.
        boxShadow: '0 -12px 0 12px #fff, 0 4px 14px rgba(0,0,0,.06)',
        fontFamily: 'Sarabun, sans-serif',
        color: C.cocoa,
      }}
    >
      <Timer open={popup === 'timer'} toggle={() => toggle('timer')} onDone={p.timerDone} />
      <div style={two ? { order: 3, flexBasis: '100%', display: 'flex', justifyContent: 'center', borderTop: `1px solid ${C.line}`, paddingTop: 8 } : { display: 'contents' }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, position: 'relative' }}>
        {toolBtn('hand', 'เลื่อนหน้า')}
        {toolBtn('pen', 'ปากกา', 'pen')}
        {toolBtn('eraser', 'ยางลบ')}
        {toolBtn('text', 'ข้อความ', 'text')}
        {toolBtn('sticker', 'สติกเกอร์', 'sticker')}
        {sep}
        {quick.map((c) => (
          <button key={c} type="button" aria-label={`สี ${c}`} data-testid={`ink-color-${c.slice(1)}`} onClick={() => p.pickColor(c)} style={dot(c, p.color === c)} />
        ))}
        <button
          type="button"
          aria-label="สีอื่น"
          data-testid="ink-color-more"
          onClick={() => toggle('color')}
          style={{ ...dot('conic-gradient(red,yellow,lime,cyan,blue,magenta,red)', !(quick as readonly string[]).includes(p.color)), background: 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)' }}
        />
        {sep}
        {action('undo', 'ย้อนกลับ', p.undo, !p.canUndo)}
        {action('redo', 'ทำซ้ำ', p.redo, !p.canRedo)}
        {popup === 'pen' ? (
          <Pop left={40} width={330} testID="ink-pen-pop">
            {label('แบบเส้น')}
            <div style={{ display: 'flex', gap: 8 }}>
              {PEN_STYLES.map((s) => (
                <button key={s.id} type="button" data-testid={`ink-style-${s.id}`} aria-pressed={p.penStyle === s.id} onClick={() => p.setPenStyle(s.id)} style={chip(p.penStyle === s.id)}>
                  <svg width={60} height={24} viewBox="0 0 80 28">
                    <path d={s.id === 'highlighter' ? 'M4 16 L 76 14' : 'M4 18 C 30 4, 50 30, 76 10'} stroke={s.c ?? C.ink} strokeOpacity={s.o} strokeWidth={s.w} fill="none" strokeLinecap="round" />
                  </svg>
                  <div style={{ fontSize: 12 }}>{s.th}</div>
                </button>
              ))}
            </div>
            {label('ขนาด', 12)}
            <div style={{ display: 'flex', gap: 14 }}>
              {[4, 7, 11, 16].map((z, i) => (
                <button
                  key={z}
                  type="button"
                  aria-label={`ขนาด ${i + 1}`}
                  data-testid={`ink-size-${i + 1}`}
                  aria-pressed={p.sizeStep === i + 1}
                  onClick={() => p.setSizeStep(i + 1)}
                  style={{ width: 36, height: 36, borderRadius: '50%', border: `1px solid ${p.sizeStep === i + 1 ? C.cocoa : C.line}`, background: p.sizeStep === i + 1 ? C.sky : '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 }}
                >
                  <span style={{ width: z, height: z, borderRadius: '50%', background: C.ink }} />
                </button>
              ))}
            </div>
          </Pop>
        ) : null}
        {popup === 'color' ? (
          <Pop left={290} width={300} testID="ink-color-pop">
            {label('สี')}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6,1fr)', gap: 10, justifyItems: 'center' }}>
              {INK_PALETTE.map((c) => (
                <button key={c} type="button" aria-label={`สี ${c}`} data-testid={`ink-palette-${c.slice(1)}`} onClick={() => p.pickColor(c)} style={dot(c, p.color === c, 34)} />
              ))}
            </div>
            {label('เลือกสีเอง', 14)}
            <label style={{ position: 'relative', display: 'block', height: 44, borderRadius: 14, background: 'linear-gradient(to right,red,yellow,lime,cyan,blue,magenta,red)', cursor: 'pointer' }}>
              <input
                type="color"
                aria-label="เลือกสีเอง"
                data-testid="ink-color-custom"
                value={isInkColor(p.color) ? p.color : '#7C3AED'}
                onChange={(e) => isInkColor(e.target.value) && p.pickColor(e.target.value)}
                style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
              />
            </label>
            {p.recent.length ? (
              <>
                {label('ใช้ล่าสุด', 14)}
                <div style={{ display: 'flex', gap: 10 }}>
                  {p.recent.map((c) => (
                    <button key={c} type="button" aria-label={`สี ${c}`} onClick={() => p.pickColor(c)} style={dot(c, p.color === c, 28)} />
                  ))}
                </div>
              </>
            ) : null}
          </Pop>
        ) : null}
        {popup === 'text' ? (
          <Pop left={130} width={330} testID="ink-text-pop">
            {label('ฟอนต์')}
            {INK_FONTS.map((f) => (
              <button
                key={f}
                type="button"
                data-testid={`ink-font-${f}`}
                aria-pressed={p.font === f}
                onClick={() => p.setText({ font: f })}
                style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: 14, border: 'none', background: p.font === f ? C.sky : 'transparent', cursor: 'pointer', color: C.cocoa }}
              >
                <span style={{ fontFamily: FONT_FAMILY[f], fontSize: 18 }}>ข้อความตัวอย่าง Aa</span>
                <span style={{ fontSize: 12, opacity: 0.7, fontFamily: 'Sarabun, sans-serif' }}>{FONT_NAME[f]}</span>
              </button>
            ))}
            {label('แบบ', 10)}
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" data-testid="ink-bold" aria-pressed={p.bold} onClick={() => p.setText({ bold: !p.bold })} style={{ ...chip(p.bold), fontWeight: 800 }}>
                B ตัวหนา
              </button>
              <button type="button" data-testid="ink-underline" aria-pressed={p.underline} onClick={() => p.setText({ underline: !p.underline })} style={chip(p.underline)}>
                <u>U</u> ขีดเส้นใต้
              </button>
            </div>
          </Pop>
        ) : null}
        {popup === 'sticker' ? (
          <Pop left={180} width={380} testID="ink-sticker-pop">
            <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
              {STICKER_GROUPS.map((g, i) => (
                <button
                  key={g.th}
                  type="button"
                  onClick={() => setGroup(i)}
                  aria-pressed={group === i}
                  style={{ borderRadius: 999, padding: '4px 12px', fontSize: 13, fontWeight: 700, background: group === i ? C.cocoa : '#fff', color: group === i ? '#fff' : C.cocoa, border: `1px solid ${group === i ? C.cocoa : C.line}`, cursor: 'pointer' }}
                >
                  {g.th}
                </button>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 6, maxHeight: 300, overflowY: 'auto' }}>
              {stickers.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-label={STICKERS[n].th}
                  data-testid={`ink-sticker-${n}`}
                  onClick={() => {
                    p.placeSticker(n);
                    setPopup(null);
                  }}
                  style={{ width: 62, height: 62, background: C.paper, borderRadius: 12, border: 'none', padding: 4, cursor: 'pointer' }}
                >
                  <Image source={STICKERS[n].src} style={{ width: 54, height: 54 }} resizeMode="contain" accessibilityIgnoresInvertColors />
                </button>
              ))}
            </div>
            <div style={{ textAlign: 'center', fontSize: 12, marginTop: 8, opacity: 0.7 }}>แตะเพื่อวาง แล้วลากย้ายหรือใช้สองนิ้วย่อขยายได้</div>
          </Pop>
        ) : null}
      </div>
      </div>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        {action('save', 'บันทึกเป็น PDF', p.save, !!p.exportLocked)}
        {action('share', 'แชร์', p.share, !!p.exportLocked)}
        {action('print', 'พิมพ์', p.print, !!p.exportLocked)}
        <button
          type="button"
          data-testid="ink-exit"
          onClick={p.exit}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: C.honey, color: C.cocoa, border: `1px solid ${C.cocoa}`, borderRadius: 999, padding: '10px 16px', fontWeight: 700, fontSize: 16, boxShadow: `0 3px 0 ${C.cocoa}`, cursor: 'pointer', fontFamily: 'Sarabun, sans-serif' }}
        >
          {svg(ICON.check, C.cocoa, 16)} ออกและบันทึก
        </button>
      </div>
    </div>
  );
}

/** The floating "write on the lesson" button of the reading page (tablets only). */
export function WriteButton({ onPress }: { onPress: () => void }) {
  return (
    <button
      type="button"
      data-ink-toolbar
      data-testid="ink-write"
      onClick={onPress}
      style={{
        position: 'fixed',
        right: 28,
        // LINE mini app on a tablet: above the tab bar, which would cover it.
        bottom: showTabBar() ? TAB_BAR_HEIGHT + TAB_BAR_GAP + 16 : 28,
        zIndex: 30,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 10,
        background: C.cocoa,
        color: '#fff',
        border: 'none',
        borderRadius: 999,
        padding: '10px 22px 10px 10px',
        fontWeight: 700,
        fontSize: 18,
        fontFamily: 'Sarabun, sans-serif',
        boxShadow: '0 6px 16px rgba(0,0,0,.25)',
        cursor: 'pointer',
      }}
    >
      <span style={{ width: 48, height: 48, borderRadius: '50%', background: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
        <Image source={STICKERS['bee-hold-pencil'].src} style={{ width: 42, height: 42 }} resizeMode="contain" accessibilityIgnoresInvertColors />
      </span>
      เขียนบนบทเรียน
    </button>
  );
}

const clampScale = (s: number) => Math.min(ITEM_SCALE.max, Math.max(ITEM_SCALE.min, s));

/**
 * A typed note or a sticker on the page. Drag to move, two fingers to resize; with the eraser a tap
 * removes it; a note opens for typing when tapped with the text tool.
 */
export function PlacedItem({
  item,
  tool,
  editing,
  onEdit,
  onChange,
  onRemove,
}: {
  item: InkItem;
  tool: WriteTool;
  editing: boolean;
  onEdit: (id: string | null) => void;
  onChange: (next: InkItem) => void;
  onRemove: () => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const pts = useRef(new Map<number, [number, number]>());
  const gesture = useRef<{ x: number; y: number; ix: number; iy: number; moved: boolean; dist?: number; scale: number } | null>(null);
  const [live, setLiveState] = useState<{ x: number; y: number; scale: number } | null>(null);
  const liveRef = useRef<{ x: number; y: number; scale: number } | null>(null);
  const setLive = (next: { x: number; y: number; scale: number } | null) => {
    liveRef.current = next;
    setLiveState(next);
  };
  const interactive = tool === 'text' || tool === 'sticker' || tool === 'eraser';

  useEffect(() => {
    if (!editing) return;
    // After the tap that opened it has finished, so nothing takes the focus back.
    const id = requestAnimationFrame(() => {
      const node = el.current;
      if (!node) return;
      node.focus();
      const r = document.createRange();
      r.selectNodeContents(node);
      r.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
    });
    return () => cancelAnimationFrame(id);
  }, [editing]);

  const pos = live ?? { x: item.x, y: item.y, scale: item.scale };
  const currentPos = () => liveRef.current ?? { x: item.x, y: item.y, scale: item.scale };
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    e.stopPropagation();
    if (tool === 'eraser') {
      onRemove();
      return;
    }
    if (editing) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.current.size === 1) gesture.current = { x: e.clientX, y: e.clientY, ix: item.x, iy: item.y, moved: false, scale: item.scale };
    else if (pts.current.size === 2 && gesture.current) {
      const [a, b] = [...pts.current.values()];
      gesture.current.dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      gesture.current.scale = currentPos().scale;
      gesture.current.moved = true;
    }
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || !pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, [e.clientX, e.clientY]);
    const cur = currentPos();
    if (pts.current.size >= 2 && g.dist) {
      const [a, b] = [...pts.current.values()];
      setLive({ x: cur.x, y: cur.y, scale: clampScale((g.scale * Math.hypot(a[0] - b[0], a[1] - b[1])) / g.dist) });
      return;
    }
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (!g.moved && Math.hypot(dx, dy) < 4) return;
    g.moved = true;
    setLive({ x: g.ix + dx, y: g.iy + dy, scale: cur.scale });
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.delete(e.pointerId);
    const g = gesture.current;
    const cur = liveRef.current;
    if (pts.current.size > 0) {
      // One finger left after a pinch: carry on dragging from here.
      if (g) {
        const [rest] = [...pts.current.values()];
        const base = cur ?? { x: item.x, y: item.y, scale: item.scale };
        g.x = rest[0];
        g.y = rest[1];
        g.ix = base.x;
        g.iy = base.y;
        g.dist = undefined;
      }
      return;
    }
    gesture.current = null;
    if (g?.moved && cur) {
      onChange({ ...item, x: Math.round(cur.x), y: Math.round(cur.y), scale: Math.round(cur.scale * 100) / 100 });
      setLive(null);
    } else if (item.kind === 'text' && tool === 'text') onEdit(item.id);
    setLive(null);
  };

  const common: CSSProperties = {
    position: 'absolute',
    left: pos.x,
    top: pos.y,
    pointerEvents: interactive ? 'auto' : 'none',
    touchAction: interactive ? 'none' : 'auto',
    cursor: tool === 'eraser' ? 'cell' : interactive ? 'move' : undefined,
  };
  if (item.kind === 'sticker') {
    const name = item.sticker as StickerName;
    if (!STICKERS[name]) return null;
    const px = STICKER_PX * pos.scale;
    return (
      <div data-testid="ink-item-sticker" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} style={{ ...common, width: px, height: px }}>
        <Image source={STICKERS[name].src} style={{ width: px, height: px }} resizeMode="contain" accessibilityIgnoresInvertColors />
      </div>
    );
  }
  return (
    <div
      ref={el}
      data-testid="ink-item-text"
      role="textbox"
      aria-label="ข้อความ"
      contentEditable={editing}
      suppressContentEditableWarning
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onBlur={(e) => {
        const text = (e.currentTarget.innerText ?? '').replace(/\n+$/, '').slice(0, 500);
        onEdit(null);
        if (!text.trim()) onRemove();
        else if (text !== item.text) onChange({ ...item, text });
      }}
      style={{
        ...common,
        pointerEvents: interactive || editing ? 'auto' : 'none',
        minWidth: 40,
        maxWidth: 420 * Math.max(1, pos.scale),
        padding: '4px 8px',
        borderRadius: 8,
        border: editing ? `1.5px dashed ${item.color}` : '1.5px dashed transparent',
        background: editing ? 'rgba(255,255,255,.6)' : 'transparent',
        color: item.color,
        fontFamily: FONT_FAMILY[item.font],
        fontWeight: item.bold ? 700 : 400,
        textDecoration: item.underline ? 'underline' : 'none',
        fontSize: TEXT_PX * pos.scale,
        lineHeight: 1.4,
        whiteSpace: 'pre-wrap',
        outline: 'none',
        cursor: editing ? 'text' : common.cursor,
      }}
    >
      {item.text}
    </div>
  );
}
