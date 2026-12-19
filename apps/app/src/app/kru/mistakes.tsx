import { KRU_CATALOG, type KruPartId, bangkokDay, formatThaiDate, kruPart } from '@beeready/shared';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import { Button, Card, EmptyState, ErrorState, FilterBar, Highlight, Loading, Pill, Sticker, Tabs, Text } from '@/components/bee';
import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { errorMessage, kruApi, trialEnded } from '@/lib/kru-api';
import { holdStarted } from '@/lib/kru-handoff';
import { useKruMe, useKruOwnedData } from '@/lib/kru-hooks';
import { toastError } from '@/lib/kru-toast';

function subjectTitle(partId: KruPartId, subjectId: string): string {
  const part = kruPart(KRU_CATALOG, partId);
  return part?.subjects.find((s) => s.id === subjectId)?.shortTitle ?? subjectId;
}

/** Mistake notebook (#44): lists wrong/blank questions (no answer key) and launches redo practice. */
export default function MistakesPage() {
  const params = useLocalSearchParams<{ part?: string; subject?: string }>();
  const initialPart: 'all' | KruPartId = params.part === 'a' || params.part === 'b' ? params.part : 'all';
  const [partFilter, setPartFilter] = useState<'all' | KruPartId>(initialPart);
  const [subjectFilter, setSubjectFilter] = useState<string>(params.subject ?? 'all');
  const [starting, setStarting] = useState(false);

  const me = useKruMe();
  const activePart = partFilter === 'all' ? undefined : partFilter;
  const activeSubject = subjectFilter === 'all' ? undefined : subjectFilter;

  const list = useKruOwnedData(
    (o) => kruApi.mistakes({ part: activePart, subject: activeSubject }, o),
    [activePart, activeSubject],
    { toast: false },
  );

  // Coming back after finishing a redo set removes questions answered right.
  const seen = useRef(false);
  const reload = list.reload;
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );

  const subjectTabs = useMemo(() => {
    const subjects = activePart
      ? (kruPart(KRU_CATALOG, activePart)?.subjects ?? [])
      : KRU_CATALOG.parts.filter((p) => p.format !== 'portfolio').flatMap((p) => p.subjects);
    return [
      { id: 'all', label: 'ทุกวิชา', count: list.data?.total ?? undefined },
      ...subjects.map((s) => ({
        id: s.id,
        label: s.shortTitle,
        count: list.data?.bySubject[s.id] ?? undefined,
      })),
    ];
  }, [activePart, list.data]);

  const startPractice = async () => {
    if (!me || starting) return;
    setStarting(true);
    try {
      const sentAt = Date.now();
      const open = await kruApi.startMistakes(
        {
          ...(activePart ? { partId: activePart } : {}),
          ...(activeSubject ? { subjectId: activeSubject } : {}),
        },
        me.user.id,
      );
      holdStarted(open, me.user.id, sentAt, Date.now());
      router.push(`/kru/attempt?id=${encodeURIComponent(open.attemptId)}`);
    } catch (e) {
      if (trialEnded(e)) router.push('/kru/plans');
      else toastError(e, 'เริ่มฝึกข้อที่ผิดไม่สำเร็จ ลองอีกครั้ง');
    } finally {
      setStarting(false);
    }
  };

  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;

  return (
    <KruPage testID="kru-mistakes">
      <BackLink href={activePart ? `/kru/part?id=${activePart}` : '/kru'} label="กลับ" />
      <View className="flex-row flex-wrap items-end justify-between gap-4">
        <View className="min-w-[220px] flex-1 gap-2">
          <View className="flex-row flex-wrap items-center gap-2">
            <Highlight size="small">สมุดข้อผิด</Highlight>
            {list.data ? (
              <Pill testID="mistakes-count-pill">
                <Text variant="caption" weight="bold">{`${total} ข้อ`}</Text>
              </Pill>
            ) : null}
          </View>
          <Text variant="h1">ทบทวนข้อที่เคยพลาด</Text>
          <Text variant="small" tone="muted">
            รวมข้อที่ตอบผิดและเว้นว่างจากทุกบทเรียนและชุดฝึก ตอบถูก 1 ครั้งระบบจะนำออกจากสมุดให้อัตโนมัติ
          </Text>
        </View>
        {items.length > 0 ? (
          <Button
            variant="honey"
            size="lg"
            label="ฝึกข้อที่ผิดทั้งหมด"
            busy={starting}
            onPress={() => void startPractice()}
            testID="mistakes-start-btn"
          />
        ) : null}
      </View>

      <FilterBar
        testID="mistakes-part-filter"
        items={[
          { id: 'all', label: 'ทั้งหมด' },
          { id: 'a', label: 'ภาค ก.' },
          { id: 'b', label: 'ภาค ข.' },
        ]}
        value={partFilter}
        onChange={(next) => {
          setPartFilter(next);
          setSubjectFilter('all');
        }}
      />

      {subjectTabs.length > 2 ? (
        <Tabs
          testID="mistakes-subject-filter"
          items={subjectTabs}
          value={subjectFilter}
          onChange={setSubjectFilter}
        />
      ) : null}

      <SectionTitle title="รายการข้อที่ผิด" sub="แสดงเฉพาะโจทย์และจำนวนครั้งที่พลาด เพื่อไม่ให้จำเฉลยก่อนฝึกจริง" />

      {list.loading && !list.data ? <Loading /> : null}
      {list.error && !list.data ? (
        <ErrorState message={errorMessage(list.error, 'โหลดสมุดข้อผิดไม่สำเร็จ')} onRetry={list.reload} />
      ) : null}

      {list.data && items.length === 0 ? (
        <EmptyState
          testID="mistakes-empty"
          kind={partFilter !== 'all' || subjectFilter !== 'all' ? 'no-results' : 'empty'}
          art={<Sticker name="bee-thumbs-up" size={120} />}
          title={total === 0 ? 'ยังไม่มีข้อที่ตอบผิด' : 'ไม่พบข้อที่ผิดในหมวดที่เลือก'}
          description={
            total === 0
              ? 'ยอดเยี่ยมเลย! ทำชุดฝึกหรือแบบลองทำในบทเรียน หากมีข้อที่พลาดระบบจะเก็บไว้ให้กลับมาทบทวนที่นี่'
              : 'ลองเปลี่ยนตัวกรองภาคหรือวิชาเพื่อดูข้อที่ผิดในหมวดอื่น'
          }
          action={
            total === 0 ? (
              <Button href="/kru/part?id=a" variant="honey" label="ไปฝึกทำโจทย์" />
            ) : (
              <Button
                variant="outline"
                label="แสดงทั้งหมด"
                onPress={() => {
                  setPartFilter('all');
                  setSubjectFilter('all');
                }}
              />
            )
          }
        />
      ) : null}

      {items.length > 0 ? (
        <View className="gap-4" testID="mistakes-list">
          {items.map((item, idx) => {
            const p = kruPart(KRU_CATALOG, item.partId);
            return (
              <Card key={item.questionId} tone="white" size="box" className="gap-2" testID={`mistake-item-${idx}`}>
                <View className="flex-row flex-wrap items-center justify-between gap-2">
                  <View className="flex-row flex-wrap items-center gap-2">
                    <Pill>
                      <Text variant="caption" weight="medium">{`${p?.title ?? item.partId} · ${subjectTitle(item.partId, item.subjectId)}`}</Text>
                    </Pill>
                    <View className="rounded-full bg-[#FEF3F2] px-2.5 py-0.5">
                      <Text variant="caption" weight="bold" tone="danger">{`ผิด ${item.wrongCount} ครั้ง`}</Text>
                    </View>
                  </View>
                  <Text variant="caption" tone="muted">
                    {formatThaiDate(bangkokDay(item.updatedAt))}
                  </Text>
                </View>
                <Text variant="body">
                  {item.prompt || `ข้อสอบ ${subjectTitle(item.partId, item.subjectId)} (${item.questionId})`}
                </Text>
              </Card>
            );
          })}
        </View>
      ) : null}
    </KruPage>
  );
}
