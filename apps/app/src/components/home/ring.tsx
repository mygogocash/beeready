import { View } from 'react-native';

import type { RingProps } from './ring.types';

/** Native fallback (native builds are out of scope for v1): a plain circle; the web ring is in ring.web.tsx. */
export function Ring({ size = 32, stroke = 4, color = '#F5B400' }: RingProps) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: stroke, borderColor: color }} />;
}
