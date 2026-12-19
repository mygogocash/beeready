import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { useReducedMotion } from '@/components/bee/motion';

/**
 * Motion for the free 10-question exam (L, 2026-12-19: rewarding, but professional). Short and
 * small: a count-up for the score, a brief confetti burst on a pass. Web only; with reduced motion
 * the final value shows at once and no burst plays.
 */

/** Counts from 0 to `to` (ease-out, ~`ms`). */
export function useCountUp(to: number, ms = 800, delay = 150) {
  const reduced = useReducedMotion();
  const [v, setV] = useState(reduced || Platform.OS !== 'web' ? to : 0);
  useEffect(() => {
    if (reduced || Platform.OS !== 'web') {
      setV(to);
      return;
    }
    let raf = 0;
    const start = performance.now() + delay;
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - start) / ms));
      setV(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, ms, delay, reduced]);
  return v;
}

const CSS = `
@keyframes beeBurst{0%{opacity:0;transform:translate(0,0) rotate(0) scale(.6)}12%{opacity:1}100%{opacity:0;transform:translate(var(--x),var(--y)) rotate(var(--r)) scale(1)}}
.bee-burst{position:absolute;left:50%;top:40%;width:8px;height:12px;border-radius:2px;pointer-events:none;animation:beeBurst 1100ms cubic-bezier(.2,.8,.2,1) forwards}
@media (prefers-reduced-motion:reduce){.bee-burst{display:none}}
`;
const COLORS = ['#FFC93C', '#4A2C1C', '#7CCBF5', '#FFC7A1', '#FFE58A'];

/** A small one-time confetti burst over its parent (position it inside a relative box). */
export function Burst() {
  const reduced = useReducedMotion();
  if (Platform.OS !== 'web' || reduced) return null;
  const pieces = Array.from({ length: 22 }, (_, i) => {
    const a = (i / 22) * Math.PI * 2 + (i % 3) * 0.2;
    const d = 90 + (i % 5) * 28;
    return { x: Math.round(Math.cos(a) * d * 1.6), y: Math.round(Math.sin(a) * d - 40), r: (i % 2 ? 1 : -1) * (160 + i * 12), c: COLORS[i % COLORS.length]!, delay: (i % 4) * 40 };
  });
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, overflow: 'visible' }} testID="free-burst">
      <style>{CSS}</style>
      {pieces.map((p, i) => (
        <span
          key={i}
          className="bee-burst"
          style={{ background: p.c, animationDelay: `${p.delay}ms`, ['--x' as string]: `${p.x}px`, ['--y' as string]: `${p.y}px`, ['--r' as string]: `${p.r}deg` }}
        />
      ))}
    </View>
  );
}
