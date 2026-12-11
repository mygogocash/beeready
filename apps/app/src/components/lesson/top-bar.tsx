import { COMBO_THRESHOLD } from '@beeready/shared';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { IconButton, ProgressBar } from '@/components/ui';

import { Txt } from './txt';

/** Lesson header: close, thin progress bar, question counter and the combo badge. */
export function LessonTopBar({
  done,
  total,
  combo,
  onClose,
}: {
  /** Questions finished (checked) so far. */
  done: number;
  total: number;
  combo: number;
  onClose: () => void;
}) {
  return (
    <View className="flex-row items-center gap-2 pb-1 pt-2">
      <IconButton testID="lesson-close" accessibilityLabel="ออกจากบทเรียน" onPress={onClose} className="-ml-2">
        <Icon name="close" size={24} color="#3C4460" />
      </IconButton>
      <ProgressBar testID="lesson-progress" value={total > 0 ? done / total : 0} />
      {combo >= COMBO_THRESHOLD ? <ComboBadge combo={combo} /> : null}
    </View>
  );
}

/** "5 ติดต่อกัน" with the flame: correct answers in a row (nextCombo). */
export function ComboBadge({ combo }: { combo: number }) {
  return (
    <View
      testID="combo-badge"
      accessibilityLabel={`ตอบถูกติดต่อกัน ${combo} ข้อ`}
      className="flex-row items-center gap-1 rounded-full border border-honey-300 bg-honey-100 py-0.5 pl-2 pr-3"
    >
      <Icon name="flame" size={16} color="#DB9D00" />
      <Txt className="text-sm font-bold text-honey-700">{combo} ติดต่อกัน</Txt>
    </View>
  );
}
