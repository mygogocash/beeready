import { type CSSProperties, type ReactNode, useEffect, useRef } from 'react';
import { Animated, Easing, Image, type ImageSourcePropType, Platform, View } from 'react-native';

import { useReducedMotion } from './motion';
import { SCENE_RATIO, SCENES } from './scene-pieces';

/**
 * Page illustrations (L picked "At the desk", 2026-12-23): the bee works at a honey desk inside a
 * cream shape, and everything else stands on that desk. Each picture is built from separate pieces,
 * drawn from the kit by scripts/build-scenes.ts (`bun run scenes`): change a picture there, not here.
 * Web shows the SVGs, so every line is sharp at any size; native shows the WebP twins.
 *
 * NEVER add a page illustration as one flat picture: add a scene. e2e/art.spec.ts fails CI on
 * a raster without its SVG twin, a drawing cut off by its frame, and a drawing with a picture inside.
 *
 * `motion` (log-in) moves every piece on its own, like the landing page hero: the shape grows, the
 * bee pops up behind the desk and breathes, the props land one by one, the apple hops, the stars twinkle.
 */

type Motion = 'grow' | 'float' | 'rise' | 'stand' | 'hop' | 'twinkle';
/** x, y, w are % of the scene's box; `origin` is the point a piece grows and turns around. */
type Piece = { src: ImageSourcePropType; ratio: number; x: number; y: number; w: number; motion: Motion; delay: number; loop: number; origin: string };
export { SCENES };
export type ArtName = keyof typeof SCENES;

const SPRING = 'cubic-bezier(.34,1.56,.64,1)';
const CSS = `
.la{position:absolute}
.la-grow{animation:laGrow 1s ${SPRING} var(--d) both}
.la-float{animation:laPop 1s ${SPRING} var(--d) both,laFloat var(--l) ease-in-out calc(var(--d) + 1s) infinite}
.la-rise{animation:laUp .9s ${SPRING} var(--d) both,laBreathe var(--l) ease-in-out calc(var(--d) + .9s) infinite}
.la-stand{animation:laUp .8s ${SPRING} var(--d) both}
.la-hop{animation:laDrop .8s ${SPRING} var(--d) both,laHop var(--l) ease-in-out calc(var(--d) + .9s) infinite}
.la-twinkle{animation:laPop .7s ${SPRING} var(--d) both,laTwinkle var(--l) ease-in-out calc(var(--d) + .7s) infinite}
@keyframes laGrow{from{scale:0}to{scale:1}}
@keyframes laPop{from{opacity:0;scale:.55}60%{opacity:1}to{opacity:1;scale:1}}
@keyframes laUp{from{opacity:0;scale:.5}40%{opacity:1}to{opacity:1;scale:1}}
@keyframes laDrop{from{opacity:0;translate:0 -60%}to{opacity:1;translate:0 0}}
@keyframes laFloat{0%,100%{translate:0 0}50%{translate:0 -5%}}
@keyframes laBreathe{0%,100%{scale:1 1}50%{scale:1 1.025}}
@keyframes laHop{0%,80%,100%{translate:0 0;rotate:0deg}88%{translate:0 -15%;rotate:6deg}}
@keyframes laTwinkle{0%,100%{scale:1;rotate:0deg}50%{scale:.55;rotate:25deg}}
@media (prefers-reduced-motion:reduce){.la{animation:none!important}}
`;

/** A page illustration at a given width. Decorative. `motion` moves each piece on its own. */
export function Art({ name, width, className = '', motion = false, testID }: { name: ArtName; width: number; className?: string; motion?: boolean; testID?: string }) {
  const web = Platform.OS === 'web';
  const pieces: readonly Piece[] = SCENES[name];
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
      // Never wider than its column (iPad portrait, foldables): the pieces are placed in %, so they shrink with it.
      style={{ width, maxWidth: '100%', aspectRatio: SCENE_RATIO }}
      className={className}
    >
      {web && motion ? <style>{CSS}</style> : null}
      {pieces.map((p, i) => {
        const picture = <Image source={p.src} alt="" resizeMode="contain" style={{ width: '100%', height: '100%' }} />;
        if (!motion) {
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
                transformOrigin: p.origin,
                '--d': `${p.delay}ms`,
                '--l': `${p.loop}ms`,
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
  const { delay, loop: period, motion } = p;
  useEffect(() => {
    if (reduced) {
      enter.setValue(1);
      swing.setValue(0);
      return;
    }
    const to = (toValue: number, part: number) => Animated.timing(swing, { toValue, duration: period * part, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
    const spring = Animated.spring(enter, { toValue: 1, friction: 6, tension: 60, delay, useNativeDriver: true });
    // The apple rests, then hops; the other pieces go out and back.
    const loop = period ? Animated.loop(Animated.sequence(motion === 'hop' ? [Animated.delay(period * 0.8), to(1, 0.08), to(0, 0.12)] : [to(1, 0.5), to(0, 0.5)])) : null;
    const timer = setTimeout(() => loop?.start(), delay + 900);
    spring.start();
    return () => {
      clearTimeout(timer);
      spring.stop();
      loop?.stop();
    };
  }, [reduced, enter, swing, delay, period, motion]);
  const turn = motion === 'twinkle' ? 25 : motion === 'hop' ? 6 : 0;
  const lift = motion === 'hop' ? -8 : motion === 'float' ? -6 : 0;
  const from = { grow: 0, float: 0.55, rise: 0.5, stand: 0.5, hop: 1, twinkle: 0.55 }[motion];
  return (
    <Animated.View
      style={{
        position: 'absolute',
        left: `${p.x}%`,
        top: `${p.y}%`,
        width: `${p.w}%`,
        aspectRatio: p.ratio,
        opacity: enter.interpolate({ inputRange: [0, 0.4], outputRange: [0, 1], extrapolate: 'clamp' }),
        transformOrigin: p.origin,
        transform: [
          { translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [motion === 'hop' ? -40 : 0, 0] }) },
          { translateY: swing.interpolate({ inputRange: [0, 1], outputRange: [0, lift] }) },
          { rotate: swing.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${turn}deg`] }) },
          { scale: enter.interpolate({ inputRange: [0, 1], outputRange: [from, 1] }) },
          { scale: swing.interpolate({ inputRange: [0, 1], outputRange: [1, motion === 'twinkle' ? 0.55 : 1] }) },
          { scaleY: swing.interpolate({ inputRange: [0, 1], outputRange: [1, motion === 'rise' ? 1.025 : 1] }) },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}
