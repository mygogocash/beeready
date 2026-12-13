import { type ReactNode, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, type StyleProp, type ViewStyle } from 'react-native';

/**
 * Motion (picked design options "Apple: purposeful motion" + "Framer: micro-interactions").
 * Rules: motion only guides the eye or answers a tap; it is short (under 0.6 s), eases out, and is
 * off when the device asks for reduced motion (here for Animated, in global.css for CSS transitions).
 */
const EASE = Easing.bezier(0.2, 0.8, 0.2, 1);

/** True when the device asks for reduced motion (live). */
export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => alive && setReduced(v)).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduced;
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
 * After it lands the wrapper drops its transform, so sticky children and fixed layers still work.
 */
export function Reveal({ index = 0, children, style }: { index?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  const [done, setDone] = useState(false);
  useEffect(() => {
    const a = Animated.timing(v, { toValue: 1, duration: 520, delay: Math.min(index, 6) * 70, easing: EASE, useNativeDriver: Platform.OS !== 'web' });
    a.start(({ finished }) => finished && setDone(true));
    return () => a.stop();
  }, [v, index]);
  if (reduced || done) return <Animated.View style={style}>{children}</Animated.View>;
  return <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }] }]}>{children}</Animated.View>;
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
