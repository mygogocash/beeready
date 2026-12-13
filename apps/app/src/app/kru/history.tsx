import { KRU_CATALOG, type HistoryRow, type KruPartId, attemptPct, formatThaiDate, bangkokDay, kruPart } from '@beeready/shared';
import { Link, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { PartBanner } from '@/components/kru/part-banner';
import { ErrorState, Loading, T } from '@/components/ui';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { useKruData } from '@/lib/kru-hooks';

type Tab = 'passed' | 'below' | 'inProgress';

/** Practice history of a part: passed, below 60%, in progress. The เฉลย of a finished set is always one tap away. */
export default function History() {
  const params = useLocalSearchParams<{ part?: string; tab?: string }>();
  const part = kruPart(KRU_CATALOG, params.part ?? 'a') ?? kruPart(KRU_CATALOG, 'a')!;
  const [tab, setTab] = useState<Tab>((['passed', 'below', 'inProgress'] as const).find((t) => t === params.tab) ?? 'passed');
  const h = useKruData(() => kruApi.history(part.id as KruPartId), [part.id], { toast: false });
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
      <SectionTitle title="Practice history" sub={`ชุดที่เคยทำทั้งหมดของ ${part.title}`} right={<T className="text-sm">เกณฑ์ผ่าน {KRU_CATALOG.passPct}%</T>} />
      <View className="flex-row flex-wrap gap-2">
        {tabs.map(([t, label]) => (
          <Pressable key={t} accessibilityRole="tab" accessibilityState={{ selected: tab === t }} onPress={() => setTab(t)} className={`rounded-xl border px-4 py-2 ${tab === t ? 'border-navy-900 bg-navy-900' : 'border-ink-300'}`}>
            <T className={tab === t ? 'text-white' : ''}>
              {label} {h.data ? h.data[t].length : ''}
            </T>
          </Pressable>
        ))}
      </View>
      {h.loading ? <Loading /> : h.error ? <ErrorState message={errorMessage(h.error, 'โหลดประวัติไม่สำเร็จ')} onRetry={h.reload} /> : null}
      {h.data && rows.length === 0 ? <T className="text-ink-500">ยังไม่มีชุดในหมวดนี้</T> : null}
      <View testID="history-rows" className="gap-3">
        {rows.map((r) => (
          <View key={r.attemptId} className="flex-row flex-wrap items-center justify-between gap-3 rounded-3xl border border-ink-900 bg-ink-100 px-5 py-4">
            <View className="min-w-[140px]">
              <T className="font-bold">{r.title}</T>
              <T className="text-sm text-ink-500">{formatThaiDate(bangkokDay(r.at))}</T>
            </View>
            <T>{r.questionCount} ข้อ</T>
            {tab === 'inProgress' ? (
              <T className="text-ink-500">ยังไม่ส่ง</T>
            ) : (
              <T>
                <T className="text-2xl font-bold">{r.pct}%</T> {r.correct} / {r.questionCount}
              </T>
            )}
            <Link href={tab === 'inProgress' ? `/kru/attempt?id=${r.attemptId}` : `/kru/attempt?id=${r.attemptId}&view=review`} className="rounded-xl border border-ink-900 px-3 py-2">
              <T className="text-sm">{tab === 'inProgress' ? 'ทำต่อ' : 'ดูเฉลย'}</T>
            </Link>
          </View>
        ))}
      </View>
    </KruPage>
  );
}
