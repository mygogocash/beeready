import { View } from 'react-native';

import { Icon, type IconName } from '../icons';
import { T } from '../ui';

const TONE = {
  honey: { box: 'bg-honey-100', text: 'text-honey-700', icon: '#7A5600' },
  navy: { box: 'bg-navy-50', text: 'text-navy-700', icon: '#1B2852' },
  plain: { box: 'border border-ink-100 bg-white', text: 'text-ink-500', icon: '#687089' },
} as const;

/**
 * A small rounded label ("เร็ว ๆ นี้", "ข้อสอบตัวอย่าง", "ข้ามได้ 2 บท"). Local instead of ui.tsx's
 * Chip because Chip's own bg/text classes win over overrides passed in className.
 */
export function Pill({
  label,
  tone = 'navy',
  icon,
  className = '',
  testID,
}: {
  label: string;
  tone?: keyof typeof TONE;
  icon?: IconName;
  className?: string;
  testID?: string;
}) {
  const t = TONE[tone];
  return (
    <View testID={testID} className={`flex-row items-center gap-1 self-start rounded-full px-3 py-0.5 ${t.box} ${className}`}>
      {icon ? <Icon name={icon} size={14} color={t.icon} /> : null}
      <T className={`text-xs font-bold ${t.text}`}>{label}</T>
    </View>
  );
}
