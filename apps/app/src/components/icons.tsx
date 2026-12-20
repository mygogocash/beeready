import { Image, type ImageSourcePropType, Text } from 'react-native';

import type { IconName, IconProps } from './icons.types';

export type { IconName } from './icons.types';

const BRAND_ICONS: Partial<Record<IconName, ImageSourcePropType>> = {
  google: require('../../assets/brand/icon-google.png'),
  line: require('../../assets/brand/icon-line.png'),
  apple: require('../../assets/brand/icon-apple.png'),
};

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

export function Icon({ name, size = 22, color = '#14224A' }: IconProps) {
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
