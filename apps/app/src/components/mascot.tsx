import { Text, View } from 'react-native';

import type { BeeProps } from './mascot.types';

/** Native placeholder (native builds are out of scope for v1); the web drawing is in mascot.web.tsx. */
export function Bee({ size = 72 }: BeeProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontSize: size * 0.6 }}>🐝</Text>
    </View>
  );
}
