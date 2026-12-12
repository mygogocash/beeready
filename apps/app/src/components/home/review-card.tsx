import { reviewMinutes } from '@beeready/shared';
import { Link } from 'expo-router';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { Button, T } from '@/components/ui';

/**
 * Home: "ทบทวนข้อที่ผิด", the questions due for review today and about how long they take.
 * Hidden when nothing is due.
 */
export function HomeReviewCard({ due }: { due: number }) {
  if (due <= 0) return null;
  return (
    <View
      testID="home-review"
      className="gap-3 rounded-3xl border border-honey-200 bg-honey-50 p-4 md:flex-row md:items-center md:gap-4 md:px-5"
    >
      <View className="flex-row items-center gap-3 md:flex-1">
        <View className="h-12 w-12 items-center justify-center rounded-2xl bg-honey-100">
          <Icon name="refresh" size={24} color="#7A5600" />
        </View>
        <View className="flex-1">
          <T className="text-lg font-bold text-navy-900">ทบทวนข้อที่ผิด</T>
          <T testID="home-review-count" className="text-sm text-ink-700">
            {`ถึงรอบทบทวน ${due} ข้อ · ราว ${reviewMinutes(due)} นาที`}
          </T>
        </View>
      </View>
      <Link href="/review" asChild>
        <Button
          testID="home-review-start"
          variant="honey"
          label="เริ่มทบทวน"
          icon={<Icon name="play" size={18} color="#0C1633" />}
          className="md:min-w-[180px]"
        />
      </Link>
    </View>
  );
}
