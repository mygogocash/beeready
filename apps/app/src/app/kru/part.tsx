import { type KruPartId, KRU_CATALOG, attemptPct, gapText, kruPart, lessonsOf } from '@beeready/shared';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Button, Card, FilterBar, Loading, NumberedRow, QuoteSlider, ErrorState, Text, TextLink } from '@/components/bee';
import { AnalysisBlock, FocusChips } from '@/components/kru/analysis';
import { LessonCard } from '@/components/kru/lesson-card';
import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { PartBanner } from '@/components/kru/part-banner';
import { kruApi, loadErrorMessage } from '@/lib/kru-api';
import { useKruOwnedData } from '@/lib/kru-hooks';

/** Cheer-up quotes for the dark slider at the bottom of a ภาค page. */
const CHEERS = [
  ['วันนี้ทำได้แค่ชุดเดียวก็ไม่เป็นไร ทุกข้อที่ฝึกคือคะแนนที่เก็บไว้ในวันสอบ', 'สู้ต่ออีกนิด'],
  ['ยังไม่เก่งวันนี้ ไม่ได้แปลว่าจะไม่ผ่าน ทุกคนที่สอบติดก็เคยตอบผิดมาก่อน', 'ผิดเพื่อจำ'],
  ['ไม่ต้องรีบเท่าใคร ขอแค่ไม่หยุด ทำวันละนิดจนถึงวันสอบ', 'ค่อยเป็นค่อยไป'],
  ['ข้อที่ผิดวันนี้ คือข้อที่จะไม่ผิดในห้องสอบ อ่านเฉลยแล้วไปต่อ', 'เรียนจากเฉลย'],
  ['อีกไม่นานจะได้เป็นครูแล้ว เด็ก ๆ กำลังรอครูอยู่', 'เป้าหมายของเรา'],
] as const;

export default function PartPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const part = kruPart(KRU_CATALOG, id ?? '');
  const analysis = useKruOwnedData((o) => kruApi.analysis(o));
  const history = useKruOwnedData((o) => kruApi.history((part?.id ?? 'a') as KruPartId, o), [part?.id], { toast: false });
  const lessons = useKruOwnedData((o) => kruApi.lessons(o));
  const [filter, setFilter] = useState<string>('overall');
  const [openRow, setOpenRow] = useState<boolean>(true);

  if (!part) return <KruPage><ErrorState message="ไม่พบภาคนี้" /></KruPage>;
  // ภาค ค is the portfolio guide, not lessons and practice sets.
  if (part.format === 'portfolio') return <Redirect href="/kru/portfolio" />;
  const pa = analysis.data?.analysis.parts.find((p) => p.partId === part.id);
  const latest = analysis.data?.latestFull[part.id] ?? null;
  const list = lessonsOf(KRU_CATALOG, part.id, filter === 'overall' ? undefined : filter);
  const h = history.data;
  // The next new set of what the filter shows: the whole part, or the picked subject.
  const nextSet = h ? (filter === 'overall' ? h.nextSet : (h.nextBySubject[filter] ?? null)) : null;
  // Every set of what the filter shows (from the catalog, so it needs no history).
  const allSets = (
    <View className="gap-2" testID="all-sets">
      <Text variant="small" weight="bold">
        ชุดฝึกทั้งหมด
      </Text>
      <View className="flex-row flex-wrap gap-2">
        {KRU_CATALOG.sets
          .filter((x) => x.partId === part.id && (filter === 'overall' || x.subjectId === filter))
          .map((x) => (
            <Button key={x.id} href={`/kru/set?id=${x.id}`} variant="outline" size="sm" label={x.title} />
          ))}
      </View>
    </View>
  );

  return (
    <KruPage testID="kru-part">
      <BackLink href="/kru" label="Back" />
      <PartBanner partId={part.id} latestPct={latest ? attemptPct(latest) : null} />
      {!part.contentReady ? (
        <Card tone="white" size="card">
          <Text variant="lead">เนื้อหาภาคนี้กำลังเตรียม เร็ว ๆ นี้</Text>
        </Card>
      ) : null}

      {pa && pa.subjects.length ? (
        <>
          <Text variant="h1" className="mt-6">
            {pa.pct === null ? `${part.title} ยังไม่มีผลวิเคราะห์` : (() => {
              const f = pa.subjects.find((x) => x.status === 'focus') ?? pa.subjects.find((x) => x.status === 'near');
              const notStarted = pa.subjects.find((x) => x.pct === null);
              return f ? `${part.title} ควรเน้น ${f.shortTitle}` : notStarted ? `${part.title} ลองเริ่ม ${notStarted.shortTitle}` : `${part.title} ผ่านเกณฑ์ทุกวิชา`;
            })()}
          </Text>
          <AnalysisBlock
            kicker={`${part.title} รวม`}
            total={pa}
            passPct={analysis.data!.analysis.passPct}
            note={pa.pct === null ? 'ยังไม่มีผล ทำชุดฝึกแล้วจะเห็นว่าควรเน้นวิชาไหน' : gapText(pa)}
            columns={pa.subjects.map((s) => ({ label: s.shortTitle, line: s }))}
          />
          <FocusChips items={analysis.data!.partFocus[part.id]} />
        </>
      ) : analysis.loading ? (
        <Loading />
      ) : null}

      {part.subjects.length ? (
        <FilterBar
          testID="subject-filter"
          items={[{ id: 'overall', label: 'Overall' }, ...part.subjects.map((x) => ({ id: x.id, label: x.shortTitle }))]}
          value={filter}
          onChange={setFilter}
        />
      ) : null}

      {list.length ? (
        <>
          <SectionTitle
            title={`${filter === 'overall' ? 'Overall' : part.subjects.find((s) => s.id === filter)?.shortTitle} Lessons`}
            sub="บทเรียนสั้น ๆ เรียงจากบทแรกถึงบทสุดท้าย แถบใต้การ์ดคือความเข้าใจจากแบบลองทำ"
            right={<TextLink href={`/kru/lessons?part=${part.id}`} label="ดูบทเรียนทั้งหมด" size="body" />}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-5 pb-2 pr-4">
            {list.slice(0, 8).map((l) => (
              <LessonCard key={l.id} lesson={l} understanding={lessons.data?.understanding[l.id] ?? null} />
            ))}
          </ScrollView>
        </>
      ) : null}

      {part.contentReady ? (
        <>
          <SectionTitle title={`${filter === 'overall' ? 'Overall' : part.subjects.find((s) => s.id === filter)?.shortTitle} Practices`} sub="ทำให้ครบทั้งชุดก่อน แล้วค่อยดูเฉลย เฉลยของชุดที่ทำแล้วดูย้อนหลังได้เสมอ" />
          {h ? (
            <View testID="practice-summary" className="gap-6 md:gap-[30px]">
              <NumberedRow n="01" title="ชุดใหม่" open={openRow} onPress={() => setOpenRow((o) => !o)}>
                {nextSet ? (
                  <>
                    <Text variant="h4">{nextSet.title}</Text>
                    <Text>{nextSet.questionCount} ข้อ · ทำให้ครบทั้งชุดก่อน แล้วค่อยดูเฉลย</Text>
                    <Button href={`/kru/set?id=${nextSet.id}`} label="Start practice" testID="start-new-set" />
                  </>
                ) : (
                  <Text>ไม่มีชุดที่ยังไม่ได้เริ่มแล้ว ทำชุดที่ค้างไว้ต่อได้ที่ “ทำค้างไว้” หรือเลือกชุดที่ทำแล้วเพื่อฝึกซ้ำจากประวัติ</Text>
                )}
                {allSets}
              </NumberedRow>
              {(
                [
                  ['02', 'ผ่านแล้ว', h.passed.length, 'passed'],
                  ['03', `ต่ำกว่า ${KRU_CATALOG.passPct}%`, h.below.length, 'below'],
                  ['04', 'ทำค้างไว้', h.inProgress.length, 'inProgress'],
                ] as const
              ).map(([n, label, count, tab]) => (
                <NumberedRow key={tab} n={n} title={label} meta={`${count} ชุด`} href={`/kru/history?part=${part.id}&tab=${tab}`} />
              ))}
            </View>
          ) : history.loading ? (
            <Loading />
          ) : history.error ? (
            // The sets come from the catalog: still offered while the history can't be loaded.
            <View className="gap-4">
              <ErrorState message={loadErrorMessage(history.error, 'โหลดประวัติชุดฝึกไม่สำเร็จ')} onRetry={history.reload} />
              {allSets}
            </View>
          ) : null}
        </>
      ) : null}

      <View className="mt-10 md:mt-[70px]">
        <QuoteSlider quotes={CHEERS.map(([q, w]) => [q, w] as const)} testID="cheer" />
      </View>
    </KruPage>
  );
}
