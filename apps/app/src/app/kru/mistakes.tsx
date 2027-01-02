import { type KruCatalog, type KruPartId, bangkokDay, formatThaiDate, kruPart, stripHighlights } from '@beeready/shared';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { Button, Card, color, EmptyState, ErrorState, Loading, StatusTag, Sticker, Tabs, Text } from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import { MathText } from '@/components/kru/choices';
import { CHOICE_LETTERS } from '@/components/question';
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

  /** All of them (in batches), or only the one tapped. */
  const startPractice = async (questionId?: string) => {
    if (!me || starting) return;
    setStarting(true);
    try {
      const sentAt = Date.now();
      const open = await kruApi.startMistakes(
        questionId
          ? { questionId }
          : {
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

  const narrow = useWindowDimensions().width < 768;
  const [open, setOpen] = useState<string | null>(null);
  const [shownCount, setShownCount] = useState(REDO_BATCH);
  useEffect(() => {
    setShownCount(REDO_BATCH);
  }, [activePart, subjectFilter]);
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const visibleItems = items.slice(0, shownCount);
  const remaining = items.length - visibleItems.length;

  return (
    <KruPage testID="kru-mistakes">
      <BackLink href={`/kru/part?id=${partId}`} label="กลับ" />
      <ListHeader
        tag={`สมุดข้อผิด · ${kruPart(catalog, partId)?.title ?? ''}`}
        count={list.data ? `${total} ข้อ` : undefined}
        title="ทบทวนข้อที่เคยพลาด"
        sub="ตอบถูก 1 ครั้ง ข้อนั้นจะออกจากสมุดเอง"
        action={
          items.length > 0 ? (
            <Button variant="honey" size="lg" label={total > REDO_BATCH ? `ฝึกรอบละ ${REDO_BATCH} ข้อ` : 'ฝึกทั้งหมด'} busy={starting} onPress={() => void startPractice()} testID="mistakes-start-btn" />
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
        {visibleItems.map((item, idx) => (
          <Card key={item.questionId} tone="white" size="box" className="md:px-8" testID={`mistake-item-${idx}`}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: open === item.questionId }}
              disabled={!item.choices}
              onPress={() => setOpen((o) => (o === item.questionId ? null : item.questionId))}
              className="flex-row items-center gap-3"
              testID={`mistake-open-${idx}`}
            >
              <View className="min-w-0 flex-1 gap-1">
                {item.passage && open !== item.questionId ? <Text variant="small" tone="muted" numberOfLines={2}>{`อ่าน: ${item.passage}`}</Text> : null}
                <MathText variant="h4" text={stripHighlights(item.prompt ?? '') || `ข้อสอบ ${subjectTitle(catalog, item.partId, item.subjectId)}`} />
                <Text variant="small" tone="muted">
                  {subjectTitle(catalog, item.partId, item.subjectId)} · {formatThaiDate(bangkokDay(item.updatedAt))}
                </Text>
                {narrow ? <View className="mt-1"><StatusTag status="error" label={`ผิด ${item.wrongCount} ครั้ง`} /></View> : null}
              </View>
              {narrow ? null : <StatusTag status="error" label={`ผิด ${item.wrongCount} ครั้ง`} />}
              {item.choices ? (
                <View style={{ transform: [{ rotate: open === item.questionId ? '180deg' : '0deg' }] }} className="h-8 w-8 items-center justify-center rounded-full border-[1.5px] border-cocoa-900 bg-white">
                  <Icon name="chevron-down" size={18} color={color.ink} />
                </View>
              ) : null}
            </Pressable>
            {open === item.questionId && item.choices ? (
              <View className="mt-4 gap-3 border-t border-cocoa-200 pt-4">
                {item.passage ? (
                  <View className="rounded-[18px] border border-cocoa-200 bg-white p-4">
                    <MathText text={item.passage} />
                  </View>
                ) : null}
                <View className="gap-2">
                  {item.choices.map((c, i) => (
                    <MathText key={i} text={`${CHOICE_LETTERS[i]}. ${c}`} />
                  ))}
                </View>
                <Button variant="dark" label="ฝึกข้อนี้" busy={starting} onPress={() => void startPractice(item.questionId)} testID="mistake-redo-one" />
              </View>
            ) : null}
          </Card>
        ))}
      </View>
      {remaining > 0 ? (
        <Button
          block
          variant="outline"
          label={`แสดงเพิ่ม (${Math.min(REDO_BATCH, remaining)} จากอีก ${remaining} ข้อ)`}
          onPress={() => setShownCount((n) => n + REDO_BATCH)}
          testID="mistakes-more"
        />
      ) : null}
    </KruPage>
  );
}
