import type { ComponentProps } from 'react';
import { View } from 'react-native';

import { ProgressBar } from '@/components/ui';

/**
 * ProgressBar for column layouts. The kit's ProgressBar carries `flex-1`, which collapses its height
 * inside a column; a row wrapper lets it fill the width instead.
 */
export function Bar(props: ComponentProps<typeof ProgressBar>) {
  return (
    <View className="flex-row">
      <ProgressBar {...props} />
    </View>
  );
}
