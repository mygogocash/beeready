import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from './text';

/**
 * Calendar building blocks (the month grid lives in components/kru/calendar.tsx).
 * Mark colours from the design: สมัครสอบ honey, วันสอบ cocoa, เรียน light honey, ฝึกทำโจทย์ white with a
 * honey ring, สิ่งที่ต้องทำ white with a cocoa ring. A dashed edge means "suggested plan".
 * Month grid learned from Apple Calendar (L, 2026-12-21): no boxes, a plain number per day, a thin
 * line above each week, small dots under the number for marks. Today = honey circle number (Apple's
 * red), the picked day = sky circle (selection colour); today picked = honey circle with a sky ring.
 */
export type MarkKind = 'apply' | 'exam' | 'study' | 'practice' | 'todo';

const SWATCH: Record<MarkKind, string> = {
  apply: 'bg-hive-500 border-cocoa-900',
  exam: 'bg-cocoa-900 border-cocoa-900',
  study: 'bg-hive-100 border-hive-700',
  practice: 'bg-white border-hive-700 border-[1.5px]',
  todo: 'bg-white border-cocoa-900',
};

export function MarkSwatch({ kind, plan, size = 10, round }: { kind: MarkKind; plan?: boolean; size?: number; round?: boolean }) {
  return <View style={{ width: size, height: size, borderStyle: plan ? 'dashed' : 'solid' }} className={`${round ? 'rounded-full' : 'rounded-[3px]'} border-[1.5px] ${SWATCH[kind]}`} />;
}

export function DayCell({
  day,
  selected,
  today,
  onPress,
  label,
  children,
}: {
  day: number;
  selected?: boolean;
  today?: boolean;
  onPress: () => void;
  label: string;
  children?: ReactNode;
}) {
  const fill = today ? 'bg-hive-500' : selected ? 'bg-sky-500' : 'bg-transparent';
  const ring = today && selected ? 'border-2 border-sky-700' : 'border-2 border-transparent';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected }}
      aria-pressed={!!selected}
      onPress={onPress}
      className="h-[56px] min-w-0 flex-1 basis-0 items-center justify-center active:opacity-70"
    >
      <View className={`h-[34px] w-[34px] items-center justify-center rounded-full ${fill} ${ring}`}>
        <Text variant="body" weight={today || selected ? 'bold' : 'regular'}>
          {day}
        </Text>
      </View>
      {/* The dots hang under the number without moving it: the number stays centred between the week lines. */}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 2 }} className="h-[7px] flex-row items-center justify-center gap-[3px]">
        {children}
      </View>
    </Pressable>
  );
}
