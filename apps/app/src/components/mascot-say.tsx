import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Bee } from './mascot';
import type { BeeMood } from './mascot.types';
import { T } from './ui';

/** The mascot with a speech bubble beside it: onboarding questions, encouragement, results. */
export function MascotSay({
  mood = 'happy',
  children,
  size = 84,
  className = '',
  testID,
}: {
  mood?: BeeMood;
  children: ReactNode;
  size?: number;
  className?: string;
  testID?: string;
}) {
  return (
    <View testID={testID} className={`flex-row items-center gap-2 ${className}`}>
      <Bee mood={mood} size={size} />
      <View className="flex-1 flex-row items-center">
        {/* bubble tail */}
        <View className="h-0 w-0 border-y-[9px] border-r-[12px] border-y-transparent border-r-ink-100" />
        <View className="flex-1 rounded-2xl border-2 border-ink-100 bg-white px-4 py-3">
          {typeof children === 'string' ? <T className="text-lg font-bold text-navy-900">{children}</T> : children}
        </View>
      </View>
    </View>
  );
}
