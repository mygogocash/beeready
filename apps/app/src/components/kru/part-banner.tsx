import { KRU_CATALOG, type KruPartId, kruPart } from '@beeready/shared';
import { View } from 'react-native';

import { PassBar } from '@/components/kru/analysis';
import { T } from '@/components/ui';

/** The ภาค banner (shared by the ภาค page, All lessons and Practice history). */
export function PartBanner({ partId, latestPct }: { partId: KruPartId; latestPct: number | null }) {
  const part = kruPart(KRU_CATALOG, partId)!;
  return (
    <View testID="part-banner" className="gap-2 rounded-[40px] border border-ink-900 bg-ink-100 p-8">
      <T className="text-sm text-ink-500">ครูผู้ช่วย · {part.title}</T>
      <T className="text-4xl font-bold">{part.title}</T>
      <T className="text-ink-700">{part.subtitle}</T>
      <View className="flex-row flex-wrap items-center gap-2">
        <View className="rounded-full border border-ink-900 px-3 py-1">
          <T className="text-sm">
            สอบชุดเต็มล่าสุด <T className="font-bold">{latestPct === null ? '–' : `${latestPct}%`}</T>
          </T>
        </View>
        {latestPct !== null ? <T className="text-sm">{latestPct >= KRU_CATALOG.passPct ? 'ผ่านเกณฑ์' : 'ยังไม่ผ่านเกณฑ์'}</T> : null}
      </View>
      <PassBar pct={latestPct} passPct={KRU_CATALOG.passPct} />
    </View>
  );
}

