import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, type ImageSourcePropType, Platform, useWindowDimensions, View } from 'react-native';

import { useReducedMotion } from './motion';
import { pick } from './pick';
import { STICKERS, type StickerName } from './stickers';
import { Text } from './text';
import { color, hardShadow } from './tokens';

export { STICKERS, type StickerName } from './stickers';

/**
 * Illustrations and the mascot, exported from the approved Final art (cocoa lines, pale sky blob on
 * light cards, white blob on honey cards, honey blob on cocoa, pink flowers, sky hearts). The bee
 * PNG is unchanged from the brand board. Files: assets/kru/*.webp.
 *
 * Small pictures (bee reactions, props, rewards, states) come from the GPT sticker set: <Sticker>.
 * Slots still waiting for real art use <ArtPlaceholder> so the layout is final already: avatars
 * (GPT will draw them).
 */
export const ART = {
  'part-a': { src: require('../../../assets/kru/part-a.webp'), w: 628, h: 483 },
  'part-b': { src: require('../../../assets/kru/part-b.webp'), w: 662, h: 527 },
  'part-c': { src: require('../../../assets/kru/part-c.webp'), w: 694, h: 483 },
  'banner-a': { src: require('../../../assets/kru/banner-a.webp'), w: 858, h: 653 },
  login: { src: require('../../../assets/kru/login-art.webp'), w: 1139, h: 720 },
  about: { src: require('../../../assets/kru/about-art.webp'), w: 813, h: 615 },
  faq: { src: require('../../../assets/kru/faq-art.webp'), w: 823, h: 615 },
  contact: { src: require('../../../assets/kru/contact-art.webp'), w: 813, h: 615 },
  lesson: { src: require('../../../assets/kru/lesson-art.webp'), w: 949, h: 689 },
} as const satisfies Record<string, { src: ImageSourcePropType; w: number; h: number }>;
export type ArtName = keyof typeof ART;

const BEE = { src: pick(require('../../../assets/kru/bee.svg'), require('../../../assets/kru/bee.webp')), w: 446, h: 372 };

/** A named illustration at a given width (height keeps the aspect ratio). Decorative. */
export function Art({ name, width, className = '' }: { name: ArtName; width: number; className?: string }) {
  const a = ART[name];
  return (
    <Image
      source={a.src}
      accessibilityElementsHidden
      importantForAccessibility="no"
      alt=""
      resizeMode="contain"
      // Never wider than its column (foldable cover screens): the box may narrow, and the picture
      // scales down inside it ("contain"), keeping its shape.
      style={{ width, height: (width * a.h) / a.w, maxWidth: '100%' }}
      className={className}
    />
  );
}

/**
 * A picture from the sticker set, square. Decorative unless `label` is given (then it is announced).
 * `float` bobs it gently (2.4 s loop); off when the device asks for reduced motion.
 */
export function Sticker({
  name,
  size = 120,
  label,
  float,
  flip,
  tilt = 0,
  testID,
}: {
  name: StickerName;
  size?: number;
  label?: string;
  float?: boolean;
  flip?: boolean;
  tilt?: number;
  testID?: string;
}) {
  const reduced = useReducedMotion();
  const y = useRef(new Animated.Value(0)).current;
  const bob = !!float && !reduced;
  useEffect(() => {
    if (!bob) {
      y.setValue(0);
      return;
    }
    const half = { duration: 1200, easing: Easing.inOut(Easing.sin), useNativeDriver: Platform.OS !== 'web' };
    const loop = Animated.loop(Animated.sequence([Animated.timing(y, { toValue: -5, ...half }), Animated.timing(y, { toValue: 0, ...half })]));
    loop.start();
    return () => loop.stop();
  }, [bob, y]);
  const a11y = label
    ? { accessible: true, accessibilityRole: 'image' as const, accessibilityLabel: label, alt: label }
    : { accessibilityElementsHidden: true, importantForAccessibility: 'no' as const, alt: '' };
  return (
    <Animated.View testID={testID} style={{ width: size, height: size, maxWidth: '100%', transform: [{ translateY: y }] }}>
      <Image
        source={STICKERS[name].src}
        {...a11y}
        resizeMode="contain"
        style={{ width: '100%', height: '100%', transform: [{ scaleX: flip ? -1 : 1 }, { rotate: `${tilt}deg` }] }}
      />
    </Animated.View>
  );
}

/** The logo bee (brand board). `flip` mirrors it (facing left). */
export function Bee({ width = 120, flip, tilt = 0 }: { width?: number; flip?: boolean; tilt?: number }) {
  return (
    <Image
      source={BEE.src}
      accessibilityElementsHidden
      importantForAccessibility="no"
      alt=""
      resizeMode="contain"
      style={{ width, height: (width * BEE.h) / BEE.w, transform: [{ scaleX: flip ? -1 : 1 }, { rotate: `${tilt}deg` }] }}
    />
  );
}

/** Bundled WebP logo fallback on iOS/Android; crisp SVG URI on web. Files: public/brand/ and assets/brand/. */
export const BRAND_COLOR: ImageSourcePropType = pick({ uri: '/brand/BeeReady-Color.svg' }, require('../../../assets/brand/BeeReady-Color.webp'));
export const BRAND_WHITE: ImageSourcePropType = pick({ uri: '/brand/BeeReady-White.svg' }, require('../../../assets/brand/BeeReady-White.webp'));

/**
 * The logo: the real BeeReady logo file (public/brand/BeeReady-Color.svg on web, white version on
 * cocoa), with bundled WebP fallbacks in assets/brand/ for native iOS/Android. `size` is its
 * height; the file is 1100 x 300.
 */
export function BrandMark({ onDark, size = 64 }: { onDark?: boolean; size?: number }) {
  // Very narrow screens (foldable cover screens): a smaller logo, so header actions fit.
  // Only after mount: the static HTML has no width, and a different first render breaks hydration.
  const width = useWindowDimensions().width;
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const h = mounted && width < 340 ? Math.round(size * 0.7) : size;
  return (
    <Image
      source={onDark ? BRAND_WHITE : BRAND_COLOR}
      accessibilityRole="image"
      accessibilityLabel="BeeReady"
      alt="BeeReady"
      resizeMode="contain"
      style={{ width: (h * 1100) / 300, height: h }}
    />
  );
}

/** A dashed box that holds the place of art that is not drawn yet. */
export function ArtPlaceholder({ label, width, height, tone = 'sky' }: { label: string; width: number | `${number}%`; height: number; tone?: 'sky' | 'white' | 'honey' }) {
  const bg = { sky: 'bg-sky-100', white: 'bg-white', honey: 'bg-hive-300' }[tone];
  return (
    <View style={{ width, height, borderStyle: 'dashed' }} className={`items-center justify-center rounded-[28px] border-[1.5px] border-cocoa-500 ${bg}`}>
      <Text variant="caption" tone="muted" className="px-3 text-center">
        {label}
      </Text>
    </View>
  );
}

/**
 * Profile picture (L, 2026-12-21): the WHOLE picture inside the circle on its background colour (no
 * face crop, no photo uploads). 'bee' is the mascot; the other ids are kit stickers. Retired
 * placeholder ids (owl, cat...) show the bee.
 */
export function AvatarCircle({ id, bg, size = 40 }: { id: string; bg: string; size?: number }) {
  const sticker = id !== 'bee' && id in STICKERS ? (id as StickerName) : null;
  const art = size * 0.86;
  return (
    <View
      accessibilityLabel="รูปโปรไฟล์"
      style={{ width: size, height: size, backgroundColor: bg }}
      className="items-center justify-center overflow-hidden rounded-full border border-cocoa-900"
    >
      {sticker ? <Sticker name={sticker} size={art * 0.9} /> : <Bee width={art} />}
    </View>
  );
}

/** Practice-intro sticky note: honey paper, sky tape, hard shadow, the learner's affirmation, and a bee. */
export function StickyNote({ children, testID, bee = true, sticker = 'bee-hold-pencil', size = 'md' }: { children: ReactNode; testID?: string; bee?: boolean; sticker?: StickerName; size?: 'md' | 'lg' }) {
  // On narrow phones the bee tucks in, so it does not stick out past the screen edge.
  const narrow = useWindowDimensions().width < 1024;
  const lg = size === 'lg';
  return (
    <View testID={testID} className={lg ? 'w-full max-w-[520px] self-center' : 'self-start'} style={{ transform: [{ rotate: '-2deg' }] }}>
      <View
        style={hardShadow(lg ? 8 : 6, color.ink)}
        className={lg ? 'w-full gap-3 border border-cocoa-ink bg-[#FFE38A] px-8 pb-10 pt-12 md:px-12 md:pb-14 md:pt-16' : 'min-w-full sm:min-w-[240px] max-w-[360px] gap-1 border border-cocoa-ink bg-[#FFE38A] px-7 pb-7 pt-9'}
      >
        {children}
      </View>
      <View style={{ position: 'absolute', top: lg ? -16 : -12, left: '35%', width: lg ? 132 : 96, height: lg ? 34 : 26, backgroundColor: color.sky, opacity: 0.85 }} />
      {bee ? (
        <View pointerEvents="none" style={{ position: 'absolute', right: narrow ? -10 : lg ? -64 : -48, top: lg ? -104 : -70 }}>
          <Sticker name={sticker} size={lg && !narrow ? 168 : 112} tilt={6} float />
        </View>
      ) : null}
    </View>
  );
}

/**
 * สมุดกำลังใจ paper (L, 2026-12-20): white paper on a cream desk, so the paper never matches the
 * page behind it, and the ring holes show the desk through them (same colour as the desk). One look
 * everywhere: `filled` no longer changes the colour.
 */
const NOTEBOOK_DESK = '#FFF1D0';
export function NotebookPaper({ children, testID, grow }: { filled?: boolean; children: ReactNode; testID?: string; grow?: boolean }) {
  return (
    <View testID={testID} style={{ backgroundColor: NOTEBOOK_DESK }} className={`rounded-[30px] p-3 pb-4 md:p-5 md:pb-6 ${grow ? 'flex-1' : ''}`}>
      <View
        style={[hardShadow(3, color.ink), { backgroundColor: '#FFFFFF' }]}
        className={`overflow-hidden rounded-[22px] border-[1.5px] border-cocoa-ink py-6 pl-14 pr-5 md:py-8 md:pl-[90px] md:pr-12 ${grow ? 'flex-1' : ''}`}
      >
        <View pointerEvents="none" style={{ position: 'absolute', inset: 0 }}>
          {Array.from({ length: 30 }, (_, i) => (
            <View key={i} style={{ position: 'absolute', left: 0, right: 0, top: 43 + i * 44, height: 1, backgroundColor: '#D9E3EF' }} />
          ))}
          <View style={{ position: 'absolute', top: 0, bottom: 0, left: 44, width: 2, backgroundColor: color.sky }} className="md:left-[66px]" />
          <View style={{ position: 'absolute', left: 13, top: 30, gap: 46 }}>
            {Array.from({ length: 20 }, (_, i) => (
              <View key={i} style={{ backgroundColor: NOTEBOOK_DESK }} className="h-[18px] w-[18px] rounded-full border-[1.5px] border-cocoa-ink" />
            ))}
          </View>
        </View>
        {children}
      </View>
    </View>
  );
}
