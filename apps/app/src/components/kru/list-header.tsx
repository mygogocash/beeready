import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Highlight, Pill, Text } from '@/components/bee';

/** Header of a "my past work" page (ทำแล้ว, สมุดข้อผิด): tag + count, big heading, one line, action on the right. */
export function ListHeader({ tag, count, title, sub, action }: { tag: string; count?: string; title: string; sub: string; action?: ReactNode }) {
  return (
    <View className="flex-row flex-wrap items-end justify-between gap-4">
      <View className="min-w-[220px] flex-1 gap-2">
        <View className="flex-row flex-wrap items-center gap-2">
          <Highlight size="small">{tag}</Highlight>
          {count ? (
            <Pill>
              <Text variant="caption" weight="bold">{count}</Text>
            </Pill>
          ) : null}
        </View>
        <Text variant="h1">{title}</Text>
        <Text variant="small" tone="muted">{sub}</Text>
      </View>
      {action ?? null}
    </View>
  );
}
