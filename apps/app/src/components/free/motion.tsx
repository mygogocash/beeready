import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { useReducedMotion } from '@/components/bee/motion';

/**
 * Motion for the free 10-question exam. Round 2 (L, 2026-12-19: "too little, I almost saw
 * nothing", learn from GoGoCash): content arrives with a clear rise or pop, good news gets a
 * bouncy spring and a sparkle burst, numbers count up and then pop, art floats and stars twinkle.
 * Still professional: one move per moment, nothing loops except the slow float and twinkle.
 * Web only (CSS keyframes); native and reduced motion show the final state at once.
 */

const web = Platform.OS === 'web';
const SPRING = 'cubic-bezier(.34,1.56,.64,1)';
const OUT = 'cubic-bezier(.16,1,.3,1)';

const CSS = `
.fx-rise{animation:fxRise .8s ${OUT} both;animation-delay:var(--d,0ms)}
.fx-pop{animation:fxPop .8s ${SPRING} both;animation-delay:var(--d,0ms)}
.fx-card{animation:fxCard .8s ${SPRING} both;animation-delay:var(--d,0ms)}
.fx-slide{animation:fxSlide .5s ${OUT} both}
.fx-float{animation:fxFloat 3.6s ease-in-out 1s infinite}
.fx-pick{animation:fxPick .55s ${SPRING}}
.fx-boom{animation:fxBoom .6s ${SPRING}}
.fx-shine{position:absolute;top:0;bottom:0;left:0;width:40%;pointer-events:none;background:linear-gradient(100deg,transparent,rgba(255,255,255,.35),transparent);transform:translateX(-150%) skewX(-20deg);animation:fxShine 3.8s ease-in-out 1.4s infinite;will-change:transform}
.fx-star{position:absolute;pointer-events:none;animation:fxTwinkle 1.8s ease-in-out infinite;animation-delay:var(--d,0ms)}
.fx-spark{position:absolute;left:50%;top:50%;width:18px;height:18px;margin:-9px 0 0 -9px;pointer-events:none;animation:fxSpark 1s ${OUT} forwards}
.fx-conf{position:absolute;left:var(--ox,50%);top:var(--oy,35%);width:9px;height:14px;border-radius:2px;pointer-events:none;animation:fxConf var(--t,2000ms) cubic-bezier(.2,.6,.4,1) both;animation-delay:var(--d,0ms)}
@keyframes fxRise{from{opacity:0;translate:0 36px}to{opacity:1;translate:0 0}}
@keyframes fxPop{0%{opacity:0;scale:.55}60%{opacity:1}100%{opacity:1;scale:1}}
@keyframes fxCard{0%{opacity:0;scale:.9;translate:0 30px}100%{opacity:1;scale:1;translate:0 0}}
@keyframes fxSlide{from{opacity:0;translate:64px 0}to{opacity:1;translate:0 0}}
@keyframes fxFloat{0%,100%{translate:0 0;rotate:-2deg}50%{translate:0 -12px;rotate:2deg}}
@keyframes fxPick{0%{scale:.9}55%{scale:1.07}100%{scale:1}}
@keyframes fxBoom{0%{scale:1}45%{scale:1.3}100%{scale:1}}
@keyframes fxShine{0%{transform:translateX(-150%) skewX(-20deg)}30%,100%{transform:translateX(325%) skewX(-20deg)}}
@keyframes fxTwinkle{0%,100%{opacity:.2;scale:.5;rotate:0deg}50%{opacity:1;scale:1.15;rotate:25deg}}
@keyframes fxSpark{0%{opacity:1;translate:0 0;scale:.3}65%{opacity:1}100%{opacity:0;translate:var(--x) var(--y);scale:1.1;rotate:90deg}}
@keyframes fxConf{0%{opacity:0;translate:0 0;rotate:0deg}8%{opacity:1}45%{translate:calc(var(--x) * .8) var(--y);rotate:calc(var(--r) * .5)}100%{opacity:0;translate:var(--x) calc(var(--y) + 320px);rotate:var(--r)}}
@media (prefers-reduced-motion:reduce){.fx-rise,.fx-pop,.fx-card,.fx-slide,.fx-float,.fx-pick,.fx-boom{animation:none!important}.fx-shine,.fx-star,.fx-spark,.fx-conf{display:none}}
`;

/** The keyframes, once per page (web). */
export function FxStyle() {
  return web ? <style>{CSS}</style> : null;
}

type FxKind = 'rise' | 'pop' | 'card' | 'slide' | 'float' | 'pick' | 'boom';

/**
 * Wraps children in a box that plays one entrance (`kind`) after `delay` ms. Lays out like a View
 * (flex column); pass layout through `style`. Key it to replay.
 */
export function Fx({ kind, delay = 0, style, children, testID }: { kind: FxKind; delay?: number; style?: CSSProperties; children: ReactNode; testID?: string }) {
  if (!web) return <View testID={testID}>{children}</View>;
  return (
    <div className={`fx-${kind}`} data-testid={testID} style={{ display: 'flex', flexDirection: 'column', position: 'relative', ['--d' as string]: `${delay}ms`, ...style }}>
      {children}
    </div>
  );
}

const STAR = 'M12 0C13 8 16 11 24 12C16 13 13 16 12 24C11 16 8 13 0 12C8 11 11 8 12 0Z';
function Star({ color, size }: { color: string; size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={STAR} fill={color} />
    </svg>
  );
}

/** Slowly twinkling stars around art; `spots` are [left %, top %, size px, colour]. */
export function Twinkles({ spots }: { spots: [number, number, number, string?][] }) {
  const reduced = useReducedMotion();
  if (!web || reduced) return null;
  return (
    <>
      {spots.map(([x, y, s, c], i) => (
        <span key={i} className="fx-star" style={{ left: `${x}%`, top: `${y}%`, ['--d' as string]: `${i * 350}ms` } as CSSProperties}>
          <Star color={c ?? '#FFC93C'} size={s} />
        </span>
      ))}
    </>
  );
}

const SPARK_COLORS = ['#FFC93C', '#7CCBF5', '#FFC7A1', '#4A2C1C'];

/** A small star burst from the middle of its parent (an answer just picked). Mount to play. */
export function Sparks({ count = 12, spread = 80 }: { count?: number; spread?: number }) {
  const reduced = useReducedMotion();
  if (!web || reduced) return null;
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2;
        const d = spread * (0.7 + (i % 3) * 0.2);
        return (
          <span key={i} className="fx-spark" style={{ ['--x' as string]: `${Math.round(Math.cos(a) * d * 1.6)}px`, ['--y' as string]: `${Math.round(Math.sin(a) * d)}px` } as CSSProperties}>
            <Star color={SPARK_COLORS[i % SPARK_COLORS.length]!} size={18} />
          </span>
        );
      })}
    </>
  );
}

/** A light sheen sweeping across a solid button every few seconds (the parent clips it). */
export function Shine() {
  const reduced = useReducedMotion();
  if (!web || reduced) return null;
  return <span className="fx-shine" />;
}

/** Counts from 0 to `to` (ease-out, ~`ms`); `done` turns true at the end. */
export function useCountUp(to: number, ms = 1300, delay = 400) {
  const reduced = useReducedMotion();
  const instant = reduced || !web;
  const [v, setV] = useState(instant ? to : 0);
  useEffect(() => {
    if (instant) {
      setV((prev) => (prev === to ? prev : to));
      return;
    }
    let raf = 0;
    let last = 0;
    const start = performance.now() + delay;
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - start) / ms));
      const next = Math.round(to * (1 - Math.pow(1 - k, 3)));
      if (next !== last) {
        last = next;
        setV((prev) => (prev === next ? prev : next));
      }
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, ms, delay, instant]);
  return v;
}

const COLORS = ['#FFC93C', '#FFE58A', '#7CCBF5', '#FFC7A1', '#ffffff', '#3FA66B'];

/** Confetti on a pass: two waves that shoot up and fall across the card (inside a relative box). */
export function Burst() {
  const reduced = useReducedMotion();
  if (!web || reduced) return null;
  const n = 56;
  const pieces = Array.from({ length: n }, (_, i) => {
    const wave = i % 2;
    const a = -Math.PI / 2 + ((i / n) * 2 - 1) * 1.35;
    const d = 160 + ((i * 37) % 120);
    return {
      x: Math.round(Math.cos(a) * d * 1.8),
      y: Math.round(Math.sin(a) * d),
      r: (i % 2 ? 1 : -1) * (240 + ((i * 53) % 300)),
      c: COLORS[i % COLORS.length]!,
      delay: 500 + wave * 380 + (i % 5) * 30,
      t: 1900 + (i % 4) * 150,
      w: i % 3 === 0 ? 7 : 10,
    };
  });
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, overflow: 'visible', zIndex: 5 }} testID="free-burst">
      {pieces.map((p, i) => (
        <span
          key={i}
          className="fx-conf"
          style={{ background: p.c, width: p.w, ['--d' as string]: `${p.delay}ms`, ['--t' as string]: `${p.t}ms`, ['--x' as string]: `${p.x}px`, ['--y' as string]: `${p.y}px`, ['--r' as string]: `${p.r}deg`, ['--ox' as string]: '22%' } as CSSProperties}
        />
      ))}
    </View>
  );
}
