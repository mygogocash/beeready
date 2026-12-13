import { Text } from 'react-native';

import type { IconName, IconProps } from './icons.types';

export type { IconName } from './icons.types';

/** Native placeholder (native builds are out of scope for v1); the SVG icons are in icons.web.tsx. */
const GLYPH: Partial<Record<IconName, string>> = { flame: '🔥', star: '★', check: '✓', close: '✕', lock: '🔒', 'arrow-left': '←', 'arrow-right': '→', 'arrow-up-right': '↗', 'chevron-down': '⌄', plus: '+' };

export function Icon({ name, size = 22, color = '#14224A' }: IconProps) {
  return <Text style={{ fontSize: size * 0.8, color, width: size, textAlign: 'center' }}>{GLYPH[name] ?? '•'}</Text>;
}
