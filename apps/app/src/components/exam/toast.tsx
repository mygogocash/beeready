import { View } from 'react-native';

import { T } from '@/components/ui';

/** A small message floating above the bottom of the screen (copy confirmations). Not interactive. */
export function Toast({ message, testID = 'toast' }: { message: string | null; testID?: string }) {
  if (!message) return null;
  return (
    <View pointerEvents="none" className="absolute inset-x-0 bottom-28 items-center px-4">
      <View testID={testID} accessibilityRole="alert" className="rounded-full bg-navy-900 px-5 py-2.5 shadow-lg">
        <T className="font-bold text-white">{message}</T>
      </View>
    </View>
  );
}
