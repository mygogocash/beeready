import { useEffect } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { Bee } from '@/components/mascot';
import { Screen, T } from '@/components/ui';
import { track } from '@/lib/analytics';
import { useStore } from '@/lib/store';

/** Ranking (tab อันดับ): a placeholder until leaderboards exist. Shows only the user's own XP. */
export default function Ranking() {
  const hydrated = useStore((s) => s.hydrated);
  const xp = useStore((s) => s.summary.xp);
  const todayXp = useStore((s) => s.summary.today.xp);
  const show = (n: number) => (hydrated ? n.toLocaleString('th-TH') : '–');
  // The tab renders only while focused (see (tabs)/_layout.tsx), so this is once per visit.
  useEffect(() => track('ranking_view', {}), []);

  return (
    <Screen inTabs testID="ranking" className="items-center justify-center gap-6 py-8">
      <View className="items-center gap-3">
        <View className="h-40 w-40 items-center justify-center rounded-full bg-honey-100">
          <Bee mood="happy" size={128} />
        </View>
        <View className="flex-row items-center gap-2 rounded-full bg-navy-50 px-3 py-1">
          <Icon name="trophy" size={16} color="#33447A" />
          <T className="text-xs font-bold text-navy-700">อันดับ</T>
        </View>
        <T className="text-center text-2xl font-bold text-navy-900">ตารางอันดับกำลังมา เร็ว ๆ นี้</T>
        <T className="max-w-[420px] text-center text-ink-700">
          ระหว่างนี้สะสม XP จากบทเรียนและข้อสอบเสมือนจริงไว้ก่อน เมื่อเปิดตารางอันดับ คะแนนของคุณจะพร้อมแข่งทันที
        </T>
      </View>

      <View className="w-full max-w-[420px] flex-row gap-3" testID="ranking-xp">
        <View className="flex-1 items-center gap-1 rounded-3xl border border-ink-100 bg-white px-4 py-4">
          <Icon name="bolt" size={22} color="#F5B400" />
          <T className="text-2xl font-bold text-navy-900">{show(todayXp)}</T>
          <T className="text-xs text-ink-500">XP วันนี้</T>
        </View>
        <View className="flex-1 items-center gap-1 rounded-3xl border border-ink-100 bg-white px-4 py-4">
          <Icon name="star" size={22} color="#F5B400" />
          <T className="text-2xl font-bold text-navy-900">{show(xp)}</T>
          <T className="text-xs text-ink-500">XP สะสมทั้งหมด</T>
        </View>
      </View>
    </Screen>
  );
}
