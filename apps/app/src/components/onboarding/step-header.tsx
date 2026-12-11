import { View } from 'react-native';

import { Icon } from '../icons';
import { IconButton, ProgressBar } from '../ui';

/**
 * Top of an onboarding step: back (or close) button and a thin progress bar. The first step of
 * the first-run flow has no button; the bar then spans the full width.
 */
export function StepHeader({
  progress,
  onBack,
  onClose,
}: {
  progress: number;
  onBack?: () => void;
  onClose?: () => void;
}) {
  return (
    <View className="min-h-14 flex-row items-center gap-2 pt-1">
      {onBack ? (
        <IconButton accessibilityLabel="ย้อนกลับ" testID="onboarding-back" onPress={onBack} className="-ml-2">
          <Icon name="chevron-left" size={26} color="#14224A" />
        </IconButton>
      ) : onClose ? (
        <IconButton accessibilityLabel="ปิด" testID="onboarding-close" onPress={onClose} className="-ml-2">
          <Icon name="close" size={24} color="#14224A" />
        </IconButton>
      ) : null}
      <ProgressBar value={progress} testID="onboarding-progress" />
    </View>
  );
}
