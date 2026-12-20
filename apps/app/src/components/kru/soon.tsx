import { View } from 'react-native';

import { Text } from '@/components/bee';
import { color, hardShadow } from '@/components/bee/tokens';

/** Small "เร็ว ๆ นี้" sticker (L's pick 5B) for a card that can't be opened yet: tilted, top-right. */
export function SoonSticker({ testID }: { testID?: string }) {
  return (
    <View
      testID={testID}
      pointerEvents="none"
      style={[{ transform: [{ rotate: '8deg' }] }, hardShadow(3, color.ink)]}
      className="absolute right-3 top-3 z-10 rounded-[10px] border-[1.5px] border-cocoa-900 bg-white px-2.5 py-0.5"
    >
      <Text variant="small" weight="bold">
        เร็ว ๆ นี้
      </Text>
    </View>
  );
}
