import { type CSSProperties, type ReactNode, useEffect, useRef } from 'react';
import { Animated, Easing, Image, type ImageSourcePropType, Platform, View } from 'react-native';

import { useReducedMotion } from './motion';
import { pick } from './pick';
import { STICKERS, type StickerName } from './stickers';

/**
 * Page illustrations (L, 2026-12-23: "fix broken graphics everywhere"). Each one is a scene built
 * from separate original drawings: the kit stickers and bee, plus a few shapes drawn here (blob,
 * speech bubbles). Web shows the SVGs, so every line is sharp at any size; native shows the
 * WebP twins. They replaced nine flat WebP pictures that all carried the same badly cut-out bee.
 *
 * NEVER add a page illustration as one flat picture: add a scene. e2e/art.spec.ts fails CI on
 * a raster without its SVG twin, a drawing cut off by its frame, and a drawing with a picture inside.
 *
 * `motion` (log-in) moves every piece on its own, like the landing page hero: the shape grows, the
 * bee pops in and floats, the book and flowers fly in and sway, the sparkles twinkle.
 */

type Motion = 'grow' | 'float' | 'book' | 'sway' | 'twinkle';
/** x, y, w are % of the scene's box. `from` is where the piece flies in from (px). */
type Piece = { src: ImageSourcePropType; ratio: number; x: number; y: number; w: number; tilt?: number; flip?: boolean; motion?: Motion; delay?: number; loop?: number; from?: [number, number] };
type Place = Omit<Piece, 'src' | 'ratio'>;

const sticker = (name: StickerName, place: Place): Piece => ({ src: STICKERS[name].src, ratio: 1, ...place });
const bee = (place: Place): Piece => ({ src: pick(require('../../../assets/kru/bee.svg'), require('../../../assets/kru/bee.webp')), ratio: 892 / 744, ...place });
const BLOBS = {
  honey: pick(require('../../../assets/kru/blob-honey.svg'), require('../../../assets/kru/blob-honey.webp')),
  butter: pick(require('../../../assets/kru/blob-butter.svg'), require('../../../assets/kru/blob-butter.webp')),
  sky: pick(require('../../../assets/kru/blob-sky.svg'), require('../../../assets/kru/blob-sky.webp')),
  white: pick(require('../../../assets/kru/blob-white.svg'), require('../../../assets/kru/blob-white.webp')),
};
const blob = (tone: keyof typeof BLOBS, place: Place): Piece => ({ src: BLOBS[tone], ratio: 500 / 360, ...place });

/** The bee over an open book between two flowers (ภาค ก, and the log-in page). */
const reading = (tone: keyof typeof BLOBS): Piece[] => [
  blob(tone, { x: 2, y: 1, w: 96, motion: 'grow', delay: 100 }),
  sticker('reward-sparkle', { x: 14, y: 22, w: 9, motion: 'twinkle', delay: 900, loop: 2600 }),
  sticker('reward-sparkle', { x: 76, y: 22, w: 11, motion: 'twinkle', delay: 1300, loop: 3200 }),
  bee({ x: 27, y: 6, w: 46, motion: 'float', delay: 250, loop: 4000 }),
  sticker('flower-cosmos', { x: 3, y: 60, w: 23, motion: 'sway', delay: 620, loop: 3600, from: [-60, 40] }),
  sticker('flower-daisy', { x: 75, y: 56, w: 24, motion: 'sway', delay: 740, loop: 4400, from: [60, 40] }),
  sticker('prop-book-open', { x: 27, y: 48, w: 46, motion: 'book', delay: 500, loop: 5000, from: [0, 60] }),
];

/** Every page illustration, with the shape of its box (width / height). */
export const SCENES = {
  'part-a': { ratio: 500 / 380, pieces: reading('sky') },
  'banner-a': { ratio: 500 / 380, pieces: reading('honey') },
  'part-b': {
    ratio: 662 / 527,
    pieces: [
      blob('white', { x: 1, y: 8, w: 94 }),
      sticker('prop-heart', { x: 10, y: 26, w: 9, tilt: -8 }),
      sticker('prop-chalkboard', { x: 20, y: 22, w: 58 }),
      sticker('prop-apple', { x: 3, y: 59, w: 27 }),
      sticker('prop-pencil', { x: 73, y: 57, w: 26 }),
      bee({ x: 62, y: 1, w: 34, tilt: 6 }),
    ],
  },
  'part-c': {
    ratio: 694 / 483,
    pieces: [
      blob('butter', { x: 5, y: 1, w: 92 }),
      sticker('prop-portfolio', { x: 29, y: 24, w: 50 }),
      { src: pick(require('../../../assets/kru/bubble-hello.svg'), require('../../../assets/kru/bubble-hello.webp')), ratio: 280 / 176, x: 60, y: 6, w: 35 },
      sticker('prop-heart', { x: 33, y: 11, w: 9, tilt: -8 }),
      sticker('reward-sparkle', { x: 82, y: 58, w: 10 }),
      bee({ x: 2, y: 38, w: 37, tilt: -6, flip: true }),
    ],
  },
  about: {
    ratio: 813 / 615,
    pieces: [
      blob('honey', { x: 1, y: 8, w: 94 }),
      sticker('prop-heart', { x: 17, y: 25, w: 10, tilt: -8 }),
      sticker('reward-sparkle', { x: 78, y: 55, w: 11 }),
      sticker('flower-cosmos', { x: 3, y: 59, w: 24 }),
      sticker('prop-book-open', { x: 27, y: 38, w: 48 }),
      bee({ x: 58, y: 1, w: 39, tilt: 6 }),
    ],
  },
  faq: {
    ratio: 823 / 615,
    pieces: [
      blob('butter', { x: 5, y: 8, w: 94 }),
      { src: pick(require('../../../assets/kru/bubble-question.svg'), require('../../../assets/kru/bubble-question.webp')), ratio: 400 / 260, x: 26, y: 32, w: 54 },
      sticker('reward-sparkle', { x: 77, y: 16, w: 11 }),
      sticker('prop-heart', { x: 15, y: 62, w: 10, tilt: -8 }),
      bee({ x: 2, y: 1, w: 38, tilt: -6, flip: true }),
    ],
  },
  contact: {
    ratio: 813 / 615,
    pieces: [
      blob('honey', { x: 2, y: 5, w: 96 }),
      sticker('reward-sparkle', { x: 12, y: 24, w: 11 }),
      sticker('bee-contact-envelope', { x: 19, y: 7, w: 64 }),
    ],
  },
  /** On the cocoa lesson banner: the light shape keeps the bee's dark antennae visible. */
  lesson: {
    ratio: 949 / 689,
    pieces: [
      blob('butter', { x: 1, y: 6, w: 93 }),
      sticker('reward-sparkle', { x: 16, y: 32, w: 11 }),
      sticker('prop-heart', { x: 33, y: 17, w: 9, tilt: -8 }),
      sticker('flower-cosmos', { x: 4, y: 58, w: 24 }),
      sticker('prop-book-open', { x: 28, y: 37, w: 48 }),
      bee({ x: 60, y: 1, w: 39, tilt: 6 }),
    ],
  },
} as const satisfies Record<string, { ratio: number; pieces: readonly Piece[] }>;
export type ArtName = keyof typeof SCENES;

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

/** A page illustration at a given width. Decorative. `motion` moves each piece on its own. */
export function Art({ name, width, className = '', motion = false, testID }: { name: ArtName; width: number; className?: string; motion?: boolean; testID?: string }) {
  const web = Platform.OS === 'web';
  const scene: { ratio: number; pieces: readonly Piece[] } = SCENES[name];
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
      // Never wider than its column (iPad portrait, foldables): the pieces are placed in %, so they shrink with it.
      style={{ width, maxWidth: '100%', aspectRatio: scene.ratio }}
      className={className}
    >
      {web && motion ? <style>{CSS}</style> : null}
      {scene.pieces.map((p, i) => {
        const picture = (
          <Image source={p.src} alt="" resizeMode="contain" style={{ width: '100%', height: '100%', transform: [{ scaleX: p.flip ? -1 : 1 }, { rotate: `${p.tilt ?? 0}deg` }] }} />
        );
        if (!motion || !p.motion) {
          return (
            <View key={i} style={{ position: 'absolute', left: `${p.x}%`, top: `${p.y}%`, width: `${p.w}%`, aspectRatio: p.ratio }}>
              {picture}
            </View>
          );
        }
        return web ? (
          <div
            key={i}
            className={`la la-${p.motion}`}
            style={
              {
                left: `${p.x}%`,
                top: `${p.y}%`,
                width: `${p.w}%`,
                aspectRatio: p.ratio,
                '--d': `${p.delay ?? 0}ms`,
                '--l': `${p.loop ?? 0}ms`,
                '--fx': `${p.from?.[0] ?? 0}px`,
                '--fy': `${p.from?.[1] ?? 0}px`,
              } as CSSProperties
            }
          >
            {picture}
          </div>
        ) : (
          <NativePiece key={i} piece={p}>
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
  const { delay = 0, loop: period = 0, motion = 'grow' } = p;
  useEffect(() => {
    if (reduced) {
      enter.setValue(1);
      swing.setValue(0);
      return;
    }
    const to = (toValue: number, part: number) => Animated.timing(swing, { toValue, duration: period * part, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
    const spring = Animated.spring(enter, { toValue: 1, friction: 6, tension: 60, delay, useNativeDriver: true });
    // Flowers swing to both sides; the other pieces go out and back.
    const loop = period ? Animated.loop(Animated.sequence(motion === 'sway' ? [to(-1, 0.25), to(1, 0.5), to(0, 0.25)] : [to(1, 0.5), to(0, 0.5)])) : null;
    const timer = setTimeout(() => loop?.start(), delay + 900);
    spring.start();
    return () => {
      clearTimeout(timer);
      spring.stop();
      loop?.stop();
    };
  }, [reduced, enter, swing, delay, period, motion]);
  const turn = { grow: 0, float: 0, book: -3, sway: 6, twinkle: 25 }[motion];
  return (
    <Animated.View
      style={{
        position: 'absolute',
        left: `${p.x}%`,
        top: `${p.y}%`,
        width: `${p.w}%`,
        aspectRatio: p.ratio,
        opacity: enter.interpolate({ inputRange: [0, 0.6], outputRange: [0, 1], extrapolate: 'clamp' }),
        transformOrigin: motion === 'sway' ? '50% 92%' : '50% 50%',
        transform: [
          { translateX: enter.interpolate({ inputRange: [0, 1], outputRange: [p.from?.[0] ?? 0, 0] }) },
          { translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [p.from?.[1] ?? 0, 0] }) },
          { translateY: swing.interpolate({ inputRange: [0, 1], outputRange: [0, motion === 'float' ? -8 : 0] }) },
          { rotate: swing.interpolate({ inputRange: [-1, 1], outputRange: [`${-turn}deg`, `${turn}deg`] }) },
          { scale: enter.interpolate({ inputRange: [0, 1], outputRange: [motion === 'grow' ? 0 : 0.4, 1] }) },
          { scale: swing.interpolate({ inputRange: [0, 1], outputRange: [1, motion === 'twinkle' ? 0.6 : 1], extrapolate: 'clamp' }) },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}
