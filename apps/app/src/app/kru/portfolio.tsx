import { PORTFOLIO_NOTE, PORTFOLIO_SECTIONS, portfolioPct, sectionDone } from '@beeready/shared';
import { View } from 'react-native';

import { Card, DarkStrip, Loading, NumberedRow, PartBannerCard, Pill, ProgressLine, Sticker, Text } from '@/components/bee';
import { BackLink, KruPage, SectionTitle, TrialGate } from '@/components/kru/page';
import { useKruMe } from '@/lib/kru-hooks';
import { useKruPortfolio } from '@/lib/kru-portfolio';

/** ภาค ค guideline: the portfolio sections with the learner's own checklist progress. */
export default function Portfolio() {
  const me = useKruMe();
  const { progress } = useKruPortfolio(me?.user.id ?? null);
  if (!me) return <KruPage testID="kru-portfolio"><Loading /></KruPage>;
  if (!me.trial.hasAccess) return <KruPage><TrialGate /></KruPage>;
  const pct = portfolioPct(progress);
  return (
    <KruPage testID="kru-portfolio">
      <BackLink href="/kru" label="Back" />
      <PartBannerCard kicker="ครูผู้ช่วย · ภาค ค." title="แฟ้มสะสมงาน" subtitle="แนวทางทำแฟ้มทีละหมวด พร้อมตัวอย่างและรายการเช็กของตัวเอง" art="part-c">
        <View className="flex-row flex-wrap items-center gap-2">
          <Pill>
            <Text variant="small">
              ทำแล้ว <Text variant="small" weight="bold" testID="portfolio-pct">{pct}%</Text>
            </Text>
          </Pill>
        </View>
        <View className="w-[260px]">
          <ProgressLine pct={pct} tone="sky" label="ความคืบหน้าแฟ้ม" />
        </View>
      </PartBannerCard>

      <Card tone="white" size="box" className="flex-row items-center gap-4">
        <Sticker name="bee-point" size={72} />
        <Text variant="body" className="flex-1">
          {PORTFOLIO_NOTE}
        </Text>
      </Card>

      <SectionTitle title="Portfolio Guide" sub="เปิดทีละหมวด อ่านวิธีทำ ดูตัวอย่าง แล้วติ๊กรายการที่ทำเสร็จ" />
      <View className="gap-6 md:gap-[30px]" testID="portfolio-sections">
        {PORTFOLIO_SECTIONS.map((s) => {
          const done = sectionDone(progress, s);
          return (
            <NumberedRow
              key={s.id}
              testID={`portfolio-row-${s.id}`}
              n={String(s.order).padStart(2, '0')}
              title={s.title}
              meta={`${done}/${s.checklist.length} · ${s.summary}`}
              href={`/kru/portfolio-section?id=${s.id}`}
            />
          );
        })}
      </View>
      <DarkStrip title="ข้อมูลที่ติ๊กและโน้ตเก็บไว้ในเครื่องนี้เท่านั้น" />
    </KruPage>
  );
}
