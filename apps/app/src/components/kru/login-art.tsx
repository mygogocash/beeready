import { type CSSProperties, type ReactNode, useEffect, useRef } from 'react';
import { Animated, Easing, Image, type ImageSourcePropType, Platform, View } from 'react-native';

import { STICKERS } from '@/components/bee';
import { useReducedMotion } from '@/components/bee/motion';
import { pick } from '@/components/bee/pick';

/**
 * Log-in art (L, 2026-12-23): graphic 99 rebuilt from the original kit drawings, one picture per
 * piece, so every line is sharp and each piece moves on its own like the landing page hero: the
 * shape grows, the bee pops in and floats, the book and flowers fly in and sway, the sparkles
 * twinkle. (It was one flat WebP, banner-a, with the bee cut off inside the picture.)
 */

type Motion = 'grow' | 'float' | 'book' | 'sway' | 'twinkle';
/** x, y, w are % of the art's box, which is 500 x 380. `from` is where the piece flies in from (px). */
type Piece = { id: string; src: ImageSourcePropType; ratio: number; x: number; y: number; w: number; motion: Motion; delay: number; loop: number; from?: [number, number] };

const BOX = 500 / 380;
const PIECES: Piece[] = [
  { id: 'blob', src: pick(require('../../../assets/kru/login-blob.svg'), require('../../../assets/kru/login-blob.webp')), ratio: 500 / 360, x: 2, y: 1, w: 96, motion: 'grow', delay: 100, loop: 0 },
  { id: 'spark-left', src: STICKERS['reward-sparkle'].src, ratio: 1, x: 14, y: 22, w: 9, motion: 'twinkle', delay: 900, loop: 2600 },
  { id: 'spark-right', src: STICKERS['reward-sparkle'].src, ratio: 1, x: 76, y: 22, w: 11, motion: 'twinkle', delay: 1300, loop: 3200 },
  { id: 'bee', src: pick(require('../../../assets/kru/bee.svg'), require('../../../assets/kru/bee.webp')), ratio: 892 / 744, x: 27, y: 6, w: 46, motion: 'float', delay: 250, loop: 4000 },
  { id: 'flower-left', src: STICKERS['flower-cosmos'].src, ratio: 1, x: 3, y: 60, w: 23, motion: 'sway', delay: 620, loop: 3600, from: [-60, 40] },
  { id: 'flower-right', src: STICKERS['flower-daisy'].src, ratio: 1, x: 75, y: 56, w: 24, motion: 'sway', delay: 740, loop: 4400, from: [60, 40] },
  { id: 'book', src: STICKERS['prop-book-open'].src, ratio: 1, x: 27, y: 48, w: 46, motion: 'book', delay: 500, loop: 5000, from: [0, 60] },
];

const SPRING = 'cubic-bezier(.34,1.56,.64,1)';
const CSS = `
.la{position:absolute}
.la-grow{animation:laGrow 1s ${SPRING} var(--d) both}
.la-float{animation:laPop 1s ${SPRING} var(--d) both,laFloat var(--l) ease-in-out calc(var(--d) + 1s) infinite}
.la-book{animation:laFly .9s ${SPRING} var(--d) both,laBook var(--l) ease-in-out calc(var(--d) + .9s) infinite}
.la-sway{transform-origin:50% 92%;animation:laFly .9s ${SPRING} var(--d) both,laSway var(--l) ease-in-out calc(var(--d) + .9s) infinite}
.la-twinkle{animation:laPop .7s ${SPRING} var(--d) both,laTwinkle var(--l) ease-in-out calc(var(--d) + .7s) infinite}
@keyframes laGrow{from{scale:0}to{scale:1}}
@keyframes laPop{from{opacity:0;scale:.55}60%{opacity:1}to{opacity:1;scale:1}}
@keyframes laFly{from{opacity:0;translate:var(--fx) var(--fy);scale:.3}to{opacity:1;translate:0 0;scale:1}}
@keyframes laFloat{0%,100%{translate:0 0}50%{translate:0 -5%}}
@keyframes laBook{0%,100%{rotate:0deg}50%{rotate:-3deg}}
@keyframes laSway{0%,100%{rotate:0deg}25%{rotate:-6deg}75%{rotate:6deg}}
@keyframes laTwinkle{0%,100%{scale:1;rotate:0deg}50%{scale:.6;rotate:25deg}}
@media (prefers-reduced-motion:reduce){.la{animation:none!important}}
`;

export function LoginArt({ width }: { width: number }) {
  const web = Platform.OS === 'web';
  return (
    <View
      testID="login-art"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
      // Never wider than its column (iPad portrait): the pieces are placed in %, so they shrink with it.
      style={{ width, maxWidth: '100%', aspectRatio: BOX }}
    >
      {web ? <style>{CSS}</style> : null}
      {PIECES.map((p) => {
        const picture = <Image source={p.src} alt="" resizeMode="contain" style={{ width: '100%', height: '100%' }} />;
        return web ? (
          <div
            key={p.id}
            className={`la la-${p.motion}`}
            style={
              {
                left: `${p.x}%`,
                top: `${p.y}%`,
                width: `${p.w}%`,
                aspectRatio: p.ratio,
                '--d': `${p.delay}ms`,
                '--l': `${p.loop}ms`,
                '--fx': `${p.from?.[0] ?? 0}px`,
                '--fy': `${p.from?.[1] ?? 0}px`,
              } as CSSProperties
            }
          >
            {picture}
          </div>
        ) : (
          <NativePiece key={p.id} piece={p}>
            {picture}
          </NativePiece>
        );
      })}
    </View>
  );
}

/** The same entrance and loop on iOS and Android. */
function NativePiece({ piece: p, children }: { piece: Piece; children: ReactNode }) {
  const reduced = useReducedMotion();
  const enter = useRef(new Animated.Value(0)).current;
  const swing = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      enter.setValue(1);
      swing.setValue(0);
      return;
    }
    const to = (toValue: number, part: number) => Animated.timing(swing, { toValue, duration: p.loop * part, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
    const spring = Animated.spring(enter, { toValue: 1, friction: 6, tension: 60, delay: p.delay, useNativeDriver: true });
    // Flowers swing to both sides; the other pieces go out and back.
    const loop = p.loop ? Animated.loop(Animated.sequence(p.motion === 'sway' ? [to(-1, 0.25), to(1, 0.5), to(0, 0.25)] : [to(1, 0.5), to(0, 0.5)])) : null;
    const timer = setTimeout(() => loop?.start(), p.delay + 900);
    spring.start();
    return () => {
      clearTimeout(timer);
      spring.stop();
      loop?.stop();
    };
  }, [reduced, enter, swing, p]);
  const turn = { grow: 0, float: 0, book: -3, sway: 6, twinkle: 25 }[p.motion];
  return (
    <Animated.View
      style={{
        position: 'absolute',
        left: `${p.x}%`,
        top: `${p.y}%`,
        width: `${p.w}%`,
        aspectRatio: p.ratio,
        opacity: enter.interpolate({ inputRange: [0, 0.6], outputRange: [0, 1], extrapolate: 'clamp' }),
        transformOrigin: p.motion === 'sway' ? '50% 92%' : '50% 50%',
        transform: [
          { translateX: enter.interpolate({ inputRange: [0, 1], outputRange: [p.from?.[0] ?? 0, 0] }) },
          { translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [p.from?.[1] ?? 0, 0] }) },
          { translateY: swing.interpolate({ inputRange: [0, 1], outputRange: [0, p.motion === 'float' ? -8 : 0] }) },
          { rotate: swing.interpolate({ inputRange: [-1, 1], outputRange: [`${-turn}deg`, `${turn}deg`] }) },
          { scale: enter.interpolate({ inputRange: [0, 1], outputRange: [p.motion === 'grow' ? 0 : 0.4, 1] }) },
          { scale: swing.interpolate({ inputRange: [0, 1], outputRange: [1, p.motion === 'twinkle' ? 0.6 : 1], extrapolate: 'clamp' }) },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}
