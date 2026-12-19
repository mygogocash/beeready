import { type KruPartId, kruPart } from '@beeready/shared';
import { View } from 'react-native';

import { type ArtName, PartBannerCard, PassBar, Pill, StatusTag, Text } from '@/components/bee';
import { useKruCatalog } from '@/lib/kru-hooks';

const BANNER_ART: Record<KruPartId, ArtName> = { a: 'banner-a', b: 'part-b', c: 'part-c' };

/** The ภาค banner (shared by the ภาค page, All lessons and Practice history): สอบชุดเต็ม % vs the 60% line. */
export function PartBanner({ partId, latestPct }: { partId: KruPartId; latestPct: number | null }) {
  const { catalog } = useKruCatalog();
  const part = kruPart(catalog, partId);
  if (!part) return null;
  const passed = latestPct !== null && latestPct >= catalog.passPct;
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
