import { type KruPartId, KRU_CATALOG, attemptPct, gapText, kruPart, lessonsOf } from '@beeready/shared';
import { Link, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AnalysisBlock, FocusChips } from '@/components/kru/analysis';
import { LessonCard } from '@/components/kru/lesson-card';
import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { PartBanner } from '@/components/kru/part-banner';
import { ErrorState, Loading, T } from '@/components/ui';
import { kruApi } from '@/lib/kru-api';
import { useKruData } from '@/lib/kru-hooks';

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
  const analysis = useKruData(() => kruApi.analysis());
  const history = useKruData(() => kruApi.history((part?.id ?? 'a') as KruPartId), [part?.id]);
  const lessons = useKruData(() => kruApi.lessons());
  const [filter, setFilter] = useState<string>('overall');
  const [cheer, setCheer] = useState(0);

  if (!part) return <KruPage><ErrorState message="ไม่พบภาคนี้" /></KruPage>;
  const pa = analysis.data?.analysis.parts.find((p) => p.partId === part.id);
  const latest = analysis.data?.latestFull[part.id] ?? null;
  const list = lessonsOf(KRU_CATALOG, part.id, filter === 'overall' ? undefined : filter);
  const h = history.data;

  return (
    <KruPage testID="kru-part">
      <BackLink href="/kru" label="Back" />
      <PartBanner partId={part.id} latestPct={latest ? attemptPct(latest) : null} />
      {!part.contentReady ? (
        <T className="text-ink-700">{part.format === 'portfolio' ? 'ภาค ค: แฟ้มสะสมงานและคำถามสัมภาษณ์ กำลังเตรียมเนื้อหา' : 'เนื้อหาภาคนี้กำลังเตรียม เร็ว ๆ นี้'}</T>
      ) : null}

      {pa && pa.subjects.length ? (
        <>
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
        <View testID="subject-filter" className="flex-row flex-wrap gap-2 rounded-2xl bg-navy-900 p-2">
          {[{ id: 'overall', shortTitle: 'Overall' }, ...part.subjects].map((s) => (
            <Pressable key={s.id} accessibilityRole="tab" accessibilityState={{ selected: filter === s.id }} onPress={() => setFilter(s.id)} className={`rounded-xl px-4 py-2 ${filter === s.id ? 'bg-white' : ''}`}>
              <T className={filter === s.id ? 'font-bold' : 'text-white'}>{s.shortTitle}</T>
            </Pressable>
          ))}
        </View>
      ) : null}

      {list.length ? (
        <>
          <SectionTitle
            title={`${filter === 'overall' ? 'Overall' : part.subjects.find((s) => s.id === filter)?.shortTitle} Lessons`}
            right={
              <Link href={`/kru/lessons?part=${part.id}`}>
                <T className="underline">ดูบทเรียนทั้งหมด</T>
              </Link>
            }
          />
          <View className="flex-row flex-wrap gap-4">
            {list.slice(0, 8).map((l) => (
              <LessonCard key={l.id} lesson={l} understanding={lessons.data?.understanding[l.id] ?? null} />
            ))}
          </View>
        </>
      ) : null}

      {part.contentReady ? (
        <>
          <SectionTitle title={`${filter === 'overall' ? 'Overall' : part.subjects.find((s) => s.id === filter)?.shortTitle} Practices`} />
          {h ? (
            <View testID="practice-summary" className="gap-3">
              {h.nextSet ? (
                <View className="gap-2 rounded-3xl border border-ink-900 bg-honey-100 p-5">
                  <T className="text-sm">01 ชุดใหม่</T>
                  <T className="text-xl font-bold">{h.nextSet.title}</T>
                  <T className="text-sm text-ink-700">{h.nextSet.questionCount} ข้อ · ทำให้ครบทั้งชุดก่อน แล้วค่อยดูเฉลย</T>
                  <Link href={`/kru/set?id=${h.nextSet.id}`} className="self-start rounded-2xl bg-navy-900 px-4 py-2" testID="start-new-set">
                    <T className="font-bold text-white">Start practice</T>
                  </Link>
                </View>
              ) : (
                <T className="text-ink-700">ทำครบทุกชุดแล้ว เลือกชุดเดิมเพื่อฝึกซ้ำได้จากประวัติ</T>
              )}
              {(
                [
                  ['02', 'ผ่านแล้ว', h.passed.length, 'passed'],
                  ['03', `ต่ำกว่า ${KRU_CATALOG.passPct}%`, h.below.length, 'below'],
                  ['04', 'ทำค้างไว้', h.inProgress.length, 'inProgress'],
                ] as const
              ).map(([n, label, count, tab]) => (
                <Link key={tab} href={`/kru/history?part=${part.id}&tab=${tab}`} className="rounded-3xl border border-ink-900 p-5">
                  <T className="text-lg">
                    {n} {label} <T className="font-bold">{count} ชุด</T>
                  </T>
                </Link>
              ))}
              <View className="gap-2">
                <T className="text-sm font-bold">ชุดฝึกทั้งหมด</T>
                <View className="flex-row flex-wrap gap-2">
                  {KRU_CATALOG.sets
                    .filter((s) => s.partId === part.id && (filter === 'overall' || s.subjectId === filter))
                    .map((s) => (
                      <Link key={s.id} href={`/kru/set?id=${s.id}`} className="rounded-xl border border-ink-300 px-3 py-2">
                        <T className="text-sm">{s.title}</T>
                      </Link>
                    ))}
                </View>
              </View>
            </View>
          ) : history.loading ? (
            <Loading />
          ) : null}
        </>
      ) : null}

      <Pressable accessibilityRole="button" accessibilityLabel="กำลังใจถัดไป" onPress={() => setCheer((c) => (c + 1) % CHEERS.length)} className="gap-2 rounded-[40px] bg-navy-900 p-8" testID="cheer">
        <T className="text-xl text-white">“{CHEERS[cheer]![0]}”</T>
        <T className="text-sm text-honey-300">
          {CHEERS[cheer]![1]} · กำลังใจจาก BeeReady ({cheer + 1}/{CHEERS.length})
        </T>
      </Pressable>
    </KruPage>
  );
}
