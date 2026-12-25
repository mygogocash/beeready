import { type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, type StyleProp, View, type ViewStyle } from 'react-native';

/**
 * Motion (picked design options "Apple: purposeful motion" + "Framer: micro-interactions").
 * Rules: motion only guides the eye or answers a tap; it is short (under 0.6 s), eases out, and is
 * off when the device asks for reduced motion (here for Animated, in global.css for CSS transitions).
 */
const EASE = Easing.bezier(0.2, 0.8, 0.2, 1);

let reducedMotion = false;
let reducedMotionSub: ReturnType<typeof AccessibilityInfo.addEventListener> | null = null;
let reducedMotionQueried = false;
const reducedMotionListeners = new Set<() => void>();

function notifyReducedMotion() {
  for (const fn of reducedMotionListeners) fn();
}

function subscribeReducedMotion(listener: () => void): () => void {
  reducedMotionListeners.add(listener);
  if (!reducedMotionQueried) {
    reducedMotionQueried = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (reducedMotion !== v) {
          reducedMotion = v;
          notifyReducedMotion();
        }
      })
      .catch(() => {});
  }
  if (!reducedMotionSub) {
    reducedMotionSub = AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => {
      if (reducedMotion !== v) {
        reducedMotion = v;
        notifyReducedMotion();
      }
    });
  }
  return () => {
    reducedMotionListeners.delete(listener);
    if (reducedMotionListeners.size === 0 && reducedMotionSub) {
      reducedMotionSub.remove?.();
      reducedMotionSub = null;
      reducedMotionQueried = false;
    }
  };
}

const getReducedMotionSnapshot = () => reducedMotion;
const getReducedMotionServerSnapshot = () => false;

/** True when the device asks for reduced motion (live, single shared listener). */
export function useReducedMotion() {
  return useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );
}

/**
 * A CSS transition on the web (width of a bar, a switch knob, a card lift). Native gets nothing,
 * so the value just jumps. global.css turns these off under prefers-reduced-motion.
 */
export function webTransition(props: string, ms = 300): ViewStyle {
  if (Platform.OS !== 'web') return {};
  return { transitionProperty: props, transitionDuration: `${ms}ms`, transitionTimingFunction: 'cubic-bezier(.2,.8,.2,1)' } as unknown as ViewStyle;
}

/**
 * Fades a block up into place when the page opens; `index` staggers blocks top to bottom.
 * `quick`: the four pages of the phone's tab bar, which come in with a fade: the whole change takes about 0.5 s.
 * After it lands the wrapper drops its transform, so sticky children and fixed layers still work.
 */
export function Reveal({ index = 0, quick = false, children, style }: { index?: number; quick?: boolean; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  const [done, setDone] = useState(false);
  useEffect(() => {
    const a = Animated.timing(v, { toValue: 1, duration: quick ? 350 : 520, delay: quick ? (Platform.OS === 'web' ? 0 : 150) + Math.min(index, 3) * 40 : Math.min(index, 6) * 70, easing: EASE, useNativeDriver: Platform.OS !== 'web' });
    a.start(({ finished }) => finished && setDone(true));
    return () => a.stop();
  }, [v, index, quick]);
  if (reduced || done) return <Animated.View style={style}>{children}</Animated.View>;
  return <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [quick ? 14 : 18, 0] }) }] }]}>{children}</Animated.View>;
}

/** Grows from 0 to its value once (score columns). Returns an Animated 0..1. */
export function useGrow(delay = 0) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      v.setValue(1);
      return;
    }
    const a = Animated.timing(v, { toValue: 1, duration: 900, delay, easing: EASE, useNativeDriver: false });
    a.start();
    return () => a.stop();
  }, [v, delay, reduced]);
  return v;
}

/** A small bounce each time `trigger` turns truthy (picking an answer, flagging a question). */
export function Pop({ trigger, children, style }: { trigger: unknown; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (reduced || !trigger) return;
    Animated.sequence([
      Animated.timing(v, { toValue: 1.06, duration: 110, easing: EASE, useNativeDriver: Platform.OS !== 'web' }),
      Animated.spring(v, { toValue: 1, friction: 4, tension: 160, useNativeDriver: Platform.OS !== 'web' }),
    ]).start();
  }, [trigger, v, reduced]);
  return <Animated.View style={[style, { transform: [{ scale: v }] }]}>{children}</Animated.View>;
}

/** A short side-to-side shake when it first shows (the learner's wrong answer in the เฉลย). */
export function Shake({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const d = Platform.OS !== 'web';
    const step = (x: number) => Animated.timing(v, { toValue: x, duration: 60, useNativeDriver: d });
    const a = Animated.sequence([Animated.delay(250), step(-6), step(6), step(-4), step(4), step(0)]);
    a.start();
    return () => a.stop();
  }, [v, reduced]);
  return <Animated.View style={[style, { transform: [{ translateX: v }] }]}>{children}</Animated.View>;
}

/** Slides up and fades in on mount (the toast). */
export function SlideUp({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) return v.setValue(1);
    const a = Animated.timing(v, { toValue: 1, duration: 260, easing: EASE, useNativeDriver: Platform.OS !== 'web' });
    a.start();
    return () => a.stop();
  }, [v, reduced]);
  return <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] }]}>{children}</Animated.View>;
}

/** Grows from 94% and fades in on mount (a popup card opening over its faded backdrop). */
export function ScaleIn({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) return v.setValue(1);
    const a = Animated.spring(v, { toValue: 1, friction: 7, tension: 120, useNativeDriver: Platform.OS !== 'web' });
    a.start();
    return () => a.stop();
  }, [v, reduced]);
  return <Animated.View style={[style, { opacity: v.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 1, 1] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }] }]}>{children}</Animated.View>;
}

/* ------------------------------------------------------------------ in view (touch screens) */

const SPRING_CSS = 'cubic-bezier(.34,1.56,.64,1)';
const OUT_CSS = 'cubic-bezier(.16,1,.3,1)';
const useIsoLayoutEffect = Platform.OS === 'web' ? useLayoutEffect : useEffect;
// Blocks that come into view in the same moment enter one after another.
let batchAt = 0;
let batchN = 0;
function nextDelay() {
  const now = Date.now();
  if (now - batchAt > 60) {
    batchAt = now;
    batchN = 0;
  }
  return Math.min(batchN++, 5) * 70;
}

type InViewKind = 'rise' | 'slide' | 'pop';
const HIDDEN: Record<InViewKind, string> = {
  rise: 'translateY(34px) scale(.96)',
  // Short, so the next card's edge is on screen while it is still hidden: that edge is what brings it in.
  slide: 'translateX(24px)',
  pop: 'scale(.82)',
};

/**
 * Phones and tablets (L, 2026-12-20: "add motion to mobile too"): there is no hover on a touch
 * screen, so blocks enter as they scroll into view instead: rise (lists), slide (swipe rows: also
 * while swiping) or pop (good news). Web touch screens only; desktop keeps its hover lifts, and
 * native and reduced motion show the block at once. After it lands it keeps no transform.
 */
export function InView({ kind = 'rise', children, className, style, onShow }: { kind?: InViewKind; children: ReactNode; className?: string; style?: StyleProp<ViewStyle>; onShow?: () => void }) {
  const reduced = useReducedMotion();
  const ref = useRef<unknown>(null);
  const [phase, setPhase] = useState<'off' | 'hidden' | 'shown'>('off');
  const [delay, setDelay] = useState(0);
  const onShowRef = useRef(onShow);
  onShowRef.current = onShow;
  useIsoLayoutEffect(() => {
    // The setting can arrive after the first pass has hidden the block, so show it again.
    if (reduced) setPhase('off');
    if (Platform.OS !== 'web' || reduced || typeof window === 'undefined' || !('IntersectionObserver' in window)) return;
    if (!window.matchMedia('(hover: none)').matches) return;
    const el = ref.current as unknown as HTMLElement | null;
    if (!el) return;
    setPhase('hidden');
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return;
        io.disconnect();
        setDelay(nextDelay());
        requestAnimationFrame(() => setPhase('shown'));
        onShowRef.current?.();
      },
      { rootMargin: '0px 0px -6% 0px', threshold: kind === 'slide' ? 0.01 : 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [reduced, kind]);
  const motion =
    phase === 'hidden'
      ? ({ opacity: 0, transform: HIDDEN[kind] } as unknown as ViewStyle)
      : phase === 'shown'
        ? ({ opacity: 1, transition: `opacity .45s ${OUT_CSS} ${delay}ms, transform ${kind === 'slide' ? '.6s' : '.75s'} ${kind === 'slide' ? OUT_CSS : SPRING_CSS} ${delay}ms` } as unknown as ViewStyle)
        : null;
  return (
    <View ref={ref as never} className={className} style={StyleSheet.flatten([style, motion])}>
      {children}
    </View>
  );
}
