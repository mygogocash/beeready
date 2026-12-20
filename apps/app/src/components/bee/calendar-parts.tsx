import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from './text';

/**
 * Calendar building blocks (the month grid lives in components/kru/calendar.tsx).
 * Mark colours from the design: สมัครสอบ honey, วันสอบ cocoa, เรียน light honey, ฝึกทำโจทย์ white with a
 * honey ring, สิ่งที่ต้องทำ white with a cocoa ring. A dashed edge means "suggested plan".
 * The picked day is sky (selection), today has a bold number.
 */
export type MarkKind = 'apply' | 'exam' | 'study' | 'practice' | 'todo';

const SWATCH: Record<MarkKind, string> = {
  apply: 'bg-hive-500 border-cocoa-900',
  exam: 'bg-cocoa-900 border-cocoa-900',
  study: 'bg-hive-100 border-hive-700',
  practice: 'bg-white border-hive-700 border-[1.5px]',
  todo: 'bg-white border-cocoa-900',
};

export function MarkSwatch({ kind, plan, size = 10 }: { kind: MarkKind; plan?: boolean; size?: number }) {
  return <View style={{ width: size, height: size, borderStyle: plan ? 'dashed' : 'solid' }} className={`rounded-[3px] border ${SWATCH[kind]}`} />;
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected }}
      aria-pressed={!!selected}
      onPress={onPress}
      className={`h-12 min-w-0 flex-1 basis-0 gap-0.5 overflow-hidden rounded-[10px] border p-1 md:h-[52px] md:p-1.5 ${selected ? 'border-cocoa-900 bg-sky-100' : 'border-cocoa-200 bg-white active:bg-hive-200'}`}
    >
      <Text variant="caption" weight={today ? 'bold' : 'regular'} className={today ? 'underline' : ''}>
        {day}
      </Text>
      <View className="flex-row flex-wrap gap-0.5">{children}</View>
    </Pressable>
  );
}
