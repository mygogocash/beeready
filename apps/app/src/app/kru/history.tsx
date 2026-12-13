import { KRU_CATALOG, type HistoryRow, type KruPartId, attemptPct, formatThaiDate, bangkokDay, kruPart } from '@beeready/shared';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Sticker, Tabs, Button, Card, EmptyState, Pill, Loading, ErrorState, StatusTag, Text } from '@/components/bee';

import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { PartBanner } from '@/components/kru/part-banner';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { useKruOwnedData } from '@/lib/kru-hooks';

type Tab = 'passed' | 'below' | 'inProgress';

const EMPTY_TEXT: Record<Tab, { title: string; description: string }> = {
  passed: { title: 'ยังไม่มีชุดที่ผ่าน', description: `ชุดที่ได้ ${KRU_CATALOG.passPct}% ขึ้นไปจะมาอยู่ที่นี่ พร้อมเฉลยให้ดูซ้ำได้ตลอด` },
  below: { title: `ยังไม่มีชุดที่ต่ำกว่า ${KRU_CATALOG.passPct}%`, description: 'ชุดที่ยังไม่ถึงเกณฑ์จะมาอยู่ที่นี่ ให้กลับมาทำอีกครั้งได้' },
  inProgress: { title: 'ไม่มีชุดที่ทำค้างไว้', description: 'ชุดที่เริ่มแล้วแต่ยังไม่ส่งจะมาอยู่ที่นี่ ให้ทำต่อจากเดิม' },
};

/** Practice history of a part: passed, below 60%, in progress. The เฉลย of a finished set is always one tap away. */
export default function History() {
  const params = useLocalSearchParams<{ part?: string; tab?: string }>();
  const part = kruPart(KRU_CATALOG, params.part ?? 'a') ?? kruPart(KRU_CATALOG, 'a')!;
  const [tab, setTab] = useState<Tab>((['passed', 'below', 'inProgress'] as const).find((t) => t === params.tab) ?? 'passed');
  const h = useKruOwnedData((o) => kruApi.history(part.id as KruPartId, o), [part.id], { toast: false });
  const tabs: [Tab, string][] = [
    ['passed', 'ผ่านแล้ว'],
    ['below', `ต่ำกว่า ${KRU_CATALOG.passPct}%`],
    ['inProgress', 'ทำค้างไว้'],
  ];
  const rows: HistoryRow[] = h.data ? h.data[tab] : [];
  return (
    <KruPage testID="kru-history">
      <BackLink href={`/kru/part?id=${part.id}`} label="Back" />
      <PartBanner partId={part.id} latestPct={h.data?.latestFull ? attemptPct(h.data.latestFull) : null} />
      <SectionTitle title="Practice history" sub={`ชุดที่เคยทำทั้งหมดของ ${part.title}`} right={<Pill>{`เกณฑ์ผ่าน ${KRU_CATALOG.passPct}%`}</Pill>} />
      <Tabs testID="history-tabs" items={tabs.map(([t, label]) => ({ id: t, label, count: h.data ? h.data[t].length : '' }))} value={tab} onChange={setTab} />
      {h.loading ? <Loading /> : h.error ? <ErrorState message={errorMessage(h.error, 'โหลดประวัติไม่สำเร็จ')} onRetry={h.reload} /> : null}
      {h.data && rows.length === 0 ? (
        <EmptyState
          testID="history-empty"
          art={<Sticker name="bee-sleepy" size={120} />}
          title={EMPTY_TEXT[tab].title}
          description={EMPTY_TEXT[tab].description}
          action={<Button href={`/kru/part?id=${part.id}`} variant="honey" label="ไปเลือกชุดฝึก" />}
        />
      ) : null}
      <View testID="history-rows" className="gap-3">
        {rows.map((r) => (
          <Card key={r.attemptId} tone="cream" size="box" className="flex-row flex-wrap items-center justify-between gap-4 md:px-8">
            <View className="min-w-[160px] flex-1">
              <Text variant="h4">{r.title}</Text>
              <Text variant="small" tone="muted">
                {formatThaiDate(bangkokDay(r.at))} · {r.questionCount} ข้อ
              </Text>
            </View>
            {tab === 'inProgress' ? (
              <StatusTag status="neutral" label="ยังไม่ส่ง" />
            ) : (
              <View className="flex-row items-center gap-3">
                <Text variant="h3">{r.pct}%</Text>
                <Text variant="small">
                  {r.correct} / {r.questionCount}
                </Text>
                <StatusTag status={tab === 'passed' ? 'ok' : 'warning'} label={tab === 'passed' ? 'ผ่าน' : 'ต่ำกว่าเกณฑ์'} />
              </View>
            )}
            <Button
              href={tab === 'inProgress' ? `/kru/attempt?id=${r.attemptId}` : `/kru/attempt?id=${r.attemptId}&view=review`}
              variant={tab === 'inProgress' ? 'dark' : 'outline'}
              size="sm"
              label={tab === 'inProgress' ? 'ทำต่อ' : 'ดูเฉลย'}
            />
          </Card>
        ))}
      </View>
    </KruPage>
  );
}
