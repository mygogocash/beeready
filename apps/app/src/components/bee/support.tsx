import { Pressable, View } from 'react-native';

import { LINE_OA_HANDLE, openLineOa } from '@/lib/support';

import { Text } from './text';

/**
 * "Need help? Message us on LINE": one small tappable line for every place a user may get stuck
 * (payment, errors, profile, 404). `lead` is the question before the link.
 */
export function SupportLink({ lead = 'ต้องการความช่วยเหลือ?', tone = 'muted', testID = 'support-line' }: { lead?: string; tone?: 'muted' | 'white'; testID?: string }) {
  return (
    <View className="flex-row flex-wrap items-center justify-center gap-x-1.5" testID={testID}>
      <Text variant="small" tone={tone}>
        {lead}
      </Text>
      <Pressable accessibilityRole="link" accessibilityLabel={`ทักไลน์ทีมงาน ${LINE_OA_HANDLE}`} onPress={() => openLineOa()} hitSlop={8} className="min-h-[32px] justify-center">
        <Text variant="small" tone={tone === 'white' ? 'white' : 'ink'} weight="medium" className="underline">
          {`ทักไลน์ทีมงาน ${LINE_OA_HANDLE}`}
        </Text>
      </Pressable>
    </View>
  );
}
