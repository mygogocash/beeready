import { Image, type ImageSourcePropType, Text } from 'react-native';

import type { IconName, IconProps } from './icons.types';

export type { IconName } from './icons.types';

const BRAND_ICONS: Partial<Record<IconName, ImageSourcePropType>> = {
  google: require('../../assets/brand/icon-google.png'),
  line: require('../../assets/brand/icon-line.png'),
  apple: require('../../assets/brand/icon-apple.png'),
};

/** Stroke icons drawn from the web paths (assets/icons, 96 px black), tinted with `color`. */
const TINT_ICONS: Partial<Record<IconName, ImageSourcePropType>> = {
  home: require('../../assets/icons/home.png'),
  bookmark: require('../../assets/icons/bookmark.png'),
  clock: require('../../assets/icons/clock.png'),
  user: require('../../assets/icons/user.png'),
  'home-arch': require('../../assets/icons/home-arch.png'),
  heart: require('../../assets/icons/heart.png'),
  'calendar-check': require('../../assets/icons/calendar-check.png'),
  bell: require('../../assets/icons/bell.png'),
  settings: require('../../assets/icons/settings.png'),
  // Arrows and marks too (L, 2026-12-21): the text glyphs (⌄ → ✕) drew tiny and off centre on iOS.
  'chevron-down': require('../../assets/icons/chevron-down.png'),
  'arrow-left': require('../../assets/icons/arrow-left.png'),
  'arrow-right': require('../../assets/icons/arrow-right.png'),
  'arrow-up-right': require('../../assets/icons/arrow-up-right.png'),
  close: require('../../assets/icons/close.png'),
  check: require('../../assets/icons/check.png'),
  plus: require('../../assets/icons/plus.png'),
};
const BOOKMARK_FILL: ImageSourcePropType = require('../../assets/icons/bookmark-fill.png');

/** Native icons: bundled PNGs for brand login marks, glyphs for simple stroke icons. */
const GLYPH: Partial<Record<IconName, string>> = {
  flame: '🔥',
  star: '★',
  check: '✓',
  close: '✕',
  lock: '🔒',
  'arrow-left': '←',
  'arrow-right': '→',
  'arrow-up-right': '↗',
  'chevron-down': '⌄',
  plus: '+',
  mail: '✉',
  phone: '📱',
};

export function Icon({ name, size = 22, color = '#14224A', filled }: IconProps) {
  const tinted = name === 'bookmark' && filled ? BOOKMARK_FILL : TINT_ICONS[name];
  if (tinted) {
    return <Image source={tinted} accessibilityElementsHidden importantForAccessibility="no" resizeMode="contain" style={{ width: size, height: size, tintColor: color }} />;
  }
  const brand = BRAND_ICONS[name];
  if (brand) {
    return (
      <Image
        source={brand}
        accessibilityElementsHidden
        importantForAccessibility="no"
        resizeMode="contain"
        style={{ width: size, height: size }}
      />
    );
  }
  return <Text style={{ fontSize: size * 0.8, color, width: size, textAlign: 'center' }}>{GLYPH[name] ?? '•'}</Text>;
}
