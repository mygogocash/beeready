import { type HistoryRow, type KruPartId, formatThaiDate, bangkokDay, kruPart } from '@beeready/shared';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, useWindowDimensions, View } from 'react-native';

import { Sticker, FilterBar, Button, Card, CircleButton, EmptyState, InView, LinkCard, Loading, ErrorState, StatusTag, Text } from '@/components/bee';
import { useCountUp } from '@/components/free/motion';
import { color } from '@/components/bee/tokens';

import { ListHeader } from '@/components/kru/list-header';
import { BackLink, KruPage } from '@/components/kru/page';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { useKruCatalog, useKruOwnedData } from '@/lib/kru-hooks';

type Tab = 'passed' | 'below' | 'inProgress';

const HISTORY_PAGE_SIZE = 20;
const COUNT_UP_TOP_N = 5;

/** Practice history of a part: passed, below 60%, in progress. The เฉลย of a finished set is always one tap away. */
export default function History() {
  const narrow = useWindowDimensions().width < 768;
  const params = useLocalSearchParams<{ part?: string; tab?: string }>();
  const { catalog } = useKruCatalog();
  const part = kruPart(catalog, params.part ?? 'a') ?? kruPart(catalog, 'a')!;
  const [tab, setTab] = useState<Tab>((['passed', 'below', 'inProgress'] as const).find((t) => t === params.tab) ?? 'passed');
  const [shownCount, setShownCount] = useState(HISTORY_PAGE_SIZE);
  const h = useKruOwnedData((o) => kruApi.history(part.id as KruPartId, o), [part.id], { toast: false });
  const emptyText: Record<Tab, { title: string; description: string }> = {
    passed: { title: 'ยังไม่มีชุดที่ผ่าน', description: `ชุดที่ได้ ${catalog.passPct}% ขึ้นไปจะมาอยู่ที่นี่ พร้อมเฉลยให้ดูซ้ำได้ตลอด` },
    below: { title: `ยังไม่มีชุดที่ต่ำกว่า ${catalog.passPct}%`, description: 'ชุดที่ยังไม่ถึงเกณฑ์จะมาอยู่ที่นี่ ให้กลับมาทำอีกครั้งได้' },
    inProgress: { title: 'ไม่มีชุดที่ทำค้างไว้', description: 'ชุดที่เริ่มแล้วแต่ยังไม่ส่งจะมาอยู่ที่นี่ ให้ทำต่อจากเดิม' },
  };
  const tabs: [Tab, string][] = [
    ['passed', 'ผ่านแล้ว'],
    ['below', `ต่ำกว่า ${catalog.passPct}%`],
    ['inProgress', 'ทำค้างไว้'],
  ];
  // No tab in the link: open the first tab that has sets, not an empty "ผ่านแล้ว 0" (new learners).
  const picked = useRef(!!params.tab);
  useEffect(() => {
    if (picked.current || !h.data) return;
    picked.current = true;
    const first = (['passed', 'below', 'inProgress'] as const).find((t) => h.data![t].length > 0);
    if (first) setTab(first);
  }, [h.data]);
  useEffect(() => {
    setShownCount(HISTORY_PAGE_SIZE);
  }, [tab, part.id]);
  const rows: HistoryRow[] = h.data ? h.data[tab] : [];
  const visibleRows = rows.slice(0, shownCount);
  const remaining = rows.length - visibleRows.length;
  return (
    <KruPage testID="kru-history">
      <BackLink href={`/kru/part?id=${part.id}`} label="กลับ" />
      <ListHeader
        tag={`ทำแล้ว · ${part.title}`}
        count={h.data ? `${h.data.passed.length + h.data.below.length + h.data.inProgress.length} ชุด` : undefined}
        title="ดูผลและเฉลยย้อนหลัง"
        sub={`เกณฑ์ผ่าน ${catalog.passPct}%`}
      />
      <FilterBar testID="history-tabs" items={tabs.map(([t, label]) => ({ id: t, label: h.data ? `${label} ${h.data[t].length}` : label }))} value={tab} onChange={(t) => { picked.current = true; setTab(t); }} />
      {h.loading ? <Loading /> : h.error ? <ErrorState message={errorMessage(h.error, 'โหลดประวัติไม่สำเร็จ')} onRetry={h.reload} /> : null}
      {h.data && rows.length === 0 ? (
        <EmptyState
          testID="history-empty"
          art={<Sticker name="bee-sleepy" size={120} />}
          title={emptyText[tab].title}
          description={emptyText[tab].description}
          action={<Button href={`/kru/part?id=${part.id}`} variant="honey" label="ไปเลือกชุดฝึก" />}
        />
      ) : null}
      <View testID="history-rows" className="gap-3">
        {visibleRows.map((r, idx) =>
          narrow ? (
            <ResultRow key={r.attemptId} r={r} tab={tab} animate={idx < COUNT_UP_TOP_N} />
          ) : (
          <Card key={r.attemptId} tone="white" size="box" className="flex-row flex-wrap items-center justify-between gap-4 md:px-8">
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
          ),
        )}
      </View>
      {remaining > 0 ? (
        <Button
          block
          variant="outline"
          label={`แสดงเพิ่ม (${Math.min(HISTORY_PAGE_SIZE, remaining)} จากอีก ${remaining} ชุด)`}
          onPress={() => setShownCount((n) => n + HISTORY_PAGE_SIZE)}
          testID="history-more"
        />
      ) : null}
    </KruPage>
  );
}

function ScoreRing({ pct, ring }: { pct: number; ring: string }) {
  return Platform.OS === 'web' ? (
    <View style={{ backgroundImage: `conic-gradient(${ring} ${pct}%, #F4E6D4 0)` } as object} className="h-16 w-16 items-center justify-center rounded-full">
      <View className="h-12 w-12 items-center justify-center rounded-full bg-white">
        <Text variant="small" weight="bold" className="font-head">
          {pct}%
        </Text>
      </View>
    </View>
  ) : (
    <View style={{ borderWidth: 8, borderColor: ring }} className="h-16 w-16 items-center justify-center rounded-full bg-white">
      <Text variant="small" weight="bold" className="font-head">
        {pct}%
      </Text>
    </View>
  );
}

function AnimatedScoreRing({ pct, ring }: { pct: number; ring: string }) {
  // The score counts up and the ring fills with it (L, 2026-12-20: motion on phones too).
  const shown = useCountUp(pct, 900, 250);
  return <ScoreRing pct={shown} ring={ring} />;
}

/** Phones (L pick 1B, 2026-12-20): score ring, title + date, status pill, arrow; the whole card opens the เฉลย (or resumes). */
function ResultRow({ r, tab, animate }: { r: HistoryRow; tab: Tab; animate: boolean }) {
  const resume = tab === 'inProgress';
  const ring = tab === 'passed' ? color.success : color.warning;
  const pct = r.pct ?? 0;
  return (
    <InView>
    <LinkCard
      href={resume ? `/kru/attempt?id=${r.attemptId}` : `/kru/attempt?id=${r.attemptId}&view=review`}
      tone="white"
      size="box"
      testID={`history-row-${r.attemptId}`}
      accessibilityLabel={`${r.title} ${resume ? 'ทำต่อ' : 'ดูเฉลย'}`}
    >
      <View className="flex-row items-center gap-3.5">
        {resume ? null : animate ? <AnimatedScoreRing pct={pct} ring={ring} /> : <ScoreRing pct={pct} ring={ring} />}
        <View className="min-w-0 flex-1 gap-1">
          <Text variant="h4">{r.title}</Text>
          <Text variant="caption" tone="muted">
            {formatThaiDate(bangkokDay(r.at))} · {resume ? `${r.questionCount} ข้อ` : `ถูก ${r.correct}/${r.questionCount}`}
          </Text>
          <View className="flex-row">
            {resume ? <StatusTag status="neutral" label="ยังไม่ส่ง" /> : <StatusTag status={tab === 'passed' ? 'ok' : 'warning'} label={tab === 'passed' ? 'ผ่าน' : 'ต่ำกว่าเกณฑ์'} />}
          </View>
        </View>
        <CircleButton icon="right" size={40} tone="dark" accessibilityLabel={resume ? 'ทำต่อ' : 'ดูเฉลย'} />
      </View>
    </LinkCard>
    </InView>
  );
}
