import { type KruPartId, kruPart } from '@beeready/shared';
import { useWindowDimensions, View } from 'react-native';

import { type ArtName, PartBannerCard, PassBar, Pill, StatusTag, Sticker, Text } from '@/components/bee';
import { hardShadow } from '@/components/bee/tokens';
import { useKruCatalog } from '@/lib/kru-hooks';

const BANNER_ART: Record<KruPartId, ArtName> = { a: 'banner-a', b: 'part-b', c: 'part-c' };

/** The ภาค banner (shared by the ภาค page, All lessons and Practice history): สอบชุดเต็ม % vs the 60% line. */
export function PartBanner({ partId, latestPct }: { partId: KruPartId; latestPct: number | null }) {
  const { catalog } = useKruCatalog();
  const part = kruPart(catalog, partId);
  if (!part) return null;
  const passed = latestPct !== null && latestPct >= catalog.passPct;
  const narrow = useWindowDimensions().width < 768;
  // Phones (L pick 2A, 2026-12-20): compact banner, bee in the corner, subjects on one line, score + bar under it.
  if (narrow)
    return (
      <View testID="part-banner" style={hardShadow(3)} className="overflow-hidden rounded-[22px] border-[1.5px] border-cocoa-900 bg-hive-200 px-4 py-4">
        <View pointerEvents="none" className="absolute right-2.5 top-2.5">
          <Sticker name="bee-read-book" size={68} />
        </View>
        <Text variant="caption" tone="muted">
          ครูผู้ช่วย
        </Text>
        <Text variant="h2">{part.title}</Text>
        <Text variant="small" className="mr-[72px] mt-1">
          {part.subjects.length ? part.subjects.map((x) => x.shortTitle).join(' · ') : part.subtitle}
        </Text>
        <View className="mt-3.5 flex-row items-center justify-between">
          <Text variant="small" weight="bold">
            สอบชุดเต็มล่าสุด {latestPct === null ? '–' : `${latestPct}%`}
          </Text>
          <Text variant="caption" tone="muted">
            เกณฑ์ผ่าน {catalog.passPct}%
          </Text>
        </View>
        <View className="mt-1.5">
          <PassBar pct={latestPct} passPct={catalog.passPct} showLabel={false} />
        </View>
      </View>
    );
  return (
    <PartBannerCard testID="part-banner" kicker={`ครูผู้ช่วย · ${part.title}`} title={part.title} subtitle={part.subtitle} art={BANNER_ART[partId]}>
      <View className="flex-row flex-wrap items-center gap-2">
        <Pill>
          <Text variant="small">
            สอบชุดเต็มล่าสุด <Text variant="small" weight="bold">{latestPct === null ? '–' : `${latestPct}%`}</Text>
          </Text>
        </Pill>
        {latestPct !== null ? <StatusTag status={passed ? 'ok' : 'warning'} label={passed ? 'ผ่านเกณฑ์' : 'ยังไม่ผ่านเกณฑ์'} /> : null}
      </View>
      <PassBar pct={latestPct} passPct={catalog.passPct} width={260} />
    </PartBannerCard>
  );
}
