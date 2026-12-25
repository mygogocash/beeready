import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Text } from './text';

/**
 * Small labels.
 * - Pill: rounded outline label ("สอบชุดเต็มล่าสุด 64%", "ขั้นที่ 1 จาก 2").
 * - StatusTag: status only (ผ่านเกณฑ์ green, ผิด red, ใกล้ผ่าน orange, ต้องเน้น honey).
 * - NumberChip: the focus chip ("1 ภาค ข. · วิชาการศึกษา 48%") with a sky number.
 * - TrialPill: the honey "ทดลองฟรี เหลือ 5 วัน" pill in the header.
 */
export function Pill({ children, tone = 'white', className = '', testID }: { children: ReactNode; tone?: 'white' | 'honey' | 'cream'; className?: string; testID?: string }) {
  const bg = { white: 'bg-white', honey: 'bg-hive-500', cream: 'bg-hive-200' }[tone];
  return (
    <View testID={testID} className={`max-w-full flex-row flex-wrap items-center gap-1.5 self-start rounded-full border-[1.5px] border-cocoa-900 px-3.5 py-1 ${bg} ${className}`}>
      {typeof children === 'string' ? <Text variant="small">{children}</Text> : children}
    </View>
  );
}

export type Status = 'ok' | 'error' | 'warning' | 'focus' | 'neutral';
// Status colour on the border and a light tint of it behind dark text: white 13 px text on the
// status colours themselves stays under 4.5:1 contrast (2.9-3.9:1).
const STATUS_BG: Record<Status, string> = {
  ok: 'bg-[#D7F0E0] border-success',
  error: 'bg-[#FBE0E1] border-danger',
  warning: 'bg-[#FDE6D5] border-warning',
  focus: 'bg-hive-500 border-hive-500',
  neutral: 'bg-white border-cocoa-900',
};

export function StatusTag({ status, label, testID }: { status: Status; label: string; testID?: string }) {
  return (
    <View testID={testID} className={`self-start rounded-full border-[1.5px] px-3 py-0.5 ${STATUS_BG[status]}`}>
      <Text variant="caption" weight="bold" tone="ink">
        {label}
      </Text>
    </View>
  );
}

/** The round sky number of a focus chip, a section number, a calendar legend. */
export function NumberDot({ n, size = 24 }: { n: number | string; size?: number }) {
  return (
    <View style={{ width: size, height: size }} className="items-center justify-center rounded-full bg-sky-100">
      <Text variant="caption" weight="medium">
        {n}
      </Text>
    </View>
  );
}

export function NumberChip({ n, label, value }: { n: number; label: string; value: string }) {
  return (
    <View className="flex-row items-center gap-2 rounded-[14px] border-[1.5px] border-cocoa-900 bg-white px-3 py-1.5">
      <NumberDot n={n} />
      <Text variant="small">{label}</Text>
      <Text variant="small" weight="bold">
        {value}
      </Text>
    </View>
  );
}

export function TrialPill({ text, testID }: { text: string; testID?: string }) {
  return (
    <View testID={testID} className="flex-row items-center gap-2 rounded-full border-[1.5px] border-cocoa-900 bg-hive-500 px-3.5 py-1.5">
      {text.startsWith('⭐') ? null : <View className="h-2 w-2 rounded-full bg-cocoa-ink" />}
      <Text variant="small" weight="medium">
        {text}
      </Text>
    </View>
  );
}
