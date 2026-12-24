import { type KruCatalog, type KruPartId, bangkokDay, formatThaiDate, kruPart, stripHighlights } from '@beeready/shared';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import { Button, Card, EmptyState, ErrorState, Loading, StatusTag, Sticker, Tabs, Text } from '@/components/bee';
import { ListHeader } from '@/components/kru/list-header';
import { BackLink, KruPage } from '@/components/kru/page';
import { errorMessage, kruApi, trialEnded } from '@/lib/kru-api';
import { holdStarted } from '@/lib/kru-handoff';
import { useKruCatalog, useKruMe, useKruOwnedData } from '@/lib/kru-hooks';
import { toastError } from '@/lib/kru-toast';

/** How many questions one redo round holds (the Worker's default). */
const REDO_BATCH = 20;

function subjectTitle(catalog: KruCatalog, partId: KruPartId, subjectId: string): string {
  const part = kruPart(catalog, partId);
  return part?.subjects.find((s) => s.id === subjectId)?.shortTitle ?? subjectId;
}

/** Mistake notebook (#44): lists wrong/blank questions (no answer key) and launches redo practice. */
export default function MistakesPage() {
  const params = useLocalSearchParams<{ part?: string; subject?: string }>();
  // One ภาค per page, like the practice history (L, 2026-12-19): ก, ข and ค are separate.
  const partId: KruPartId = params.part === 'b' || params.part === 'c' ? params.part : 'a';
  const [subjectFilter, setSubjectFilter] = useState<string>(params.subject ?? 'all');
  const [starting, setStarting] = useState(false);

  const me = useKruMe();
  const { catalog } = useKruCatalog();
  const activePart = partId;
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
    const subjects = kruPart(catalog, activePart)?.subjects ?? [];
    return [
      { id: 'all', label: 'ทุกวิชา', count: list.data?.total ?? undefined },
      ...subjects.map((s) => ({
        id: s.id,
        label: s.shortTitle,
        count: list.data?.bySubject[s.id] ?? undefined,
      })),
    ];
  }, [catalog, activePart, list.data]);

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
      <BackLink href={`/kru/part?id=${partId}`} label="กลับ" />
      <ListHeader
        tag={`สมุดข้อผิด · ${kruPart(catalog, partId)?.title ?? ''}`}
        count={list.data ? `${total} ข้อ` : undefined}
        title="ทบทวนข้อที่เคยพลาด"
        sub={total > REDO_BATCH ? `ตอบถูก 1 ครั้ง ข้อนั้นจะออกจากสมุดเอง · ฝึกครั้งละ ${REDO_BATCH} ข้อ ทำจบแล้วกดฝึกต่อได้` : 'ตอบถูก 1 ครั้ง ข้อนั้นจะออกจากสมุดเอง'}
        action={
          items.length > 0 ? (
            <Button variant="honey" size="lg" label="ฝึกทั้งหมด" busy={starting} onPress={() => void startPractice()} testID="mistakes-start-btn" />
          ) : undefined
        }
      />
      <Tabs testID="mistakes-subject-filter" items={subjectTabs} value={subjectFilter} onChange={setSubjectFilter} />

      {list.loading && !list.data ? <Loading /> : null}
      {list.error && !list.data ? (
        <ErrorState message={errorMessage(list.error, 'โหลดสมุดข้อผิดไม่สำเร็จ')} onRetry={list.reload} />
      ) : null}

      {list.data && items.length === 0 ? (
        <EmptyState
          testID="mistakes-empty"
          kind={subjectFilter !== 'all' ? 'no-results' : 'empty'}
          art={<Sticker name="bee-thumbs-up" size={120} />}
          title={total === 0 ? 'ยังไม่มีข้อที่ตอบผิด' : 'วิชานี้ไม่มีข้อที่ผิด'}
          description={total === 0 ? 'ข้อที่พลาดจากชุดฝึกและบทเรียนจะมาอยู่ที่นี่' : 'ลองเลือกวิชาอื่น'}
          action={
            total === 0 ? (
              <Button href={`/kru/part?id=${partId}`} variant="honey" label="ไปเลือกชุดฝึก" />
            ) : (
              <Button variant="outline" label="ทุกวิชา" onPress={() => setSubjectFilter('all')} />
            )
          }
        />
      ) : null}

      <View className="gap-3" testID="mistakes-list">
        {items.map((item, idx) => (
          <Card key={item.questionId} tone="white" size="box" className="flex-row flex-wrap items-center justify-between gap-4 md:px-8" testID={`mistake-item-${idx}`}>
            <View className="min-w-[200px] flex-1">
              <Text variant="h4">{stripHighlights(item.prompt ?? '') || `ข้อสอบ ${subjectTitle(catalog, item.partId, item.subjectId)}`}</Text>
              <Text variant="small" tone="muted">
                {subjectTitle(catalog, item.partId, item.subjectId)} · {formatThaiDate(bangkokDay(item.updatedAt))}
              </Text>
            </View>
            <StatusTag status="error" label={`ผิด ${item.wrongCount} ครั้ง`} />
          </Card>
        ))}
      </View>
    </KruPage>
  );
}
