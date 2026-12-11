import { formatClock, timerTone } from '@beeready/shared';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { T } from '@/components/ui';

const TONE = {
  normal: { box: 'bg-navy-800', text: 'text-white', icon: '#FFFFFF' },
  warning: { box: 'bg-honey-400', text: 'text-navy-900', icon: '#0C1633' },
  danger: { box: 'bg-bad-500', text: 'text-white', icon: '#FFFFFF' },
} as const;

/** Countdown pill: navy, honey in the last minutes, red in the last minute. */
export function ExamTimer({ remaining, total }: { remaining: number; total: number }) {
  const tone = TONE[timerTone(remaining, total)];
  const clock = formatClock(remaining);
  return (
    <View
      accessibilityRole="timer"
      accessibilityLabel={`เวลาที่เหลือ ${clock}`}
      className={`min-h-11 flex-row items-center gap-1.5 rounded-full px-3 ${tone.box}`}
    >
      <Icon name="clock" size={18} color={tone.icon} />
      <T testID="exam-timer" className={`text-lg font-bold ${tone.text}`} style={{ fontVariant: ['tabular-nums'] }}>
        {clock}
      </T>
    </View>
  );
}
