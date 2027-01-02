import { type KruCatalog, type KruPartId, kruPart } from '@beeready/shared';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { Button, Card, EmptyState, ErrorState, Loading, Sticker, Tabs, Text } from '@/components/bee';
import { ArrowRight } from '@/components/bee/icons';
import { NumberedQuestion } from '@/components/kru/choices';
import { ListHeader } from '@/components/kru/list-header';
import { KruPage } from '@/components/kru/page';
import { SaveButton } from '@/components/kru/save-button';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { useKruCatalog, useKruMe, useKruOwnedData } from '@/lib/kru-hooks';
import { setSavedFrom } from '@/lib/kru-saved';

function where(catalog: KruCatalog, partId: KruPartId, subjectId: string): string {
  const part = kruPart(catalog, partId);
  const subject = part?.subjects.find((s) => s.id === subjectId)?.shortTitle ?? '';
  return [part?.title, subject].filter(Boolean).join(' · ');
}

const SAVED_PAGE_SIZE = 20;

/**
 * บันทึกไว้ (L, 2026-12-20): lessons and questions the learner saved with the bookmark button,
 * newest first. A saved question shows its answer and เฉลย (only answered questions can be saved).
 * Unsaving here keeps the row until the page is opened again, so a mistaken tap can be undone.
 */
export default function SavedPage() {
  useKruMe();
  const { catalog } = useKruCatalog();
  const [tab, setTab] = useState<'lessons' | 'questions'>('lessons');
  const [shownCount, setShownCount] = useState(SAVED_PAGE_SIZE);
  const list = useKruOwnedData((owner) => kruApi.saved(owner), [], { toast: false });
  useEffect(() => {
    if (list.data) setSavedFrom(list.data);
  }, [list.data]);
  useEffect(() => {
    setShownCount(SAVED_PAGE_SIZE);
  }, [tab]);
  const seen = useRef(false);
  const reload = list.reload;
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  const lessons = list.data?.lessons ?? [];
  const questions = list.data?.questions ?? [];
  const shown = tab === 'lessons' ? lessons.length : questions.length;
  const visibleLessons = lessons.slice(0, shownCount);
  const visibleQuestions = questions.slice(0, shownCount);
  const remaining = shown - shownCount;

  return (
    <KruPage testID="kru-saved">
      <ListHeader tag="บันทึกไว้" count={list.data ? `${lessons.length + questions.length} รายการ` : undefined} title="เก็บไว้ทบทวน" sub="บทเรียนและข้อสอบที่กดบันทึกไว้ อยู่ที่นี่ทั้งหมด" />
      <Tabs
        testID="saved-tabs"
        items={[
          { id: 'lessons', label: 'บทเรียน', count: list.data ? lessons.length : undefined },
          { id: 'questions', label: 'ข้อสอบ', count: list.data ? questions.length : undefined },
        ]}
        value={tab}
        onChange={(v) => setTab(v as 'lessons' | 'questions')}
      />
      {list.loading && !list.data ? <Loading /> : null}
      {list.error && !list.data ? <ErrorState message={errorMessage(list.error, 'โหลดรายการที่บันทึกไว้ไม่สำเร็จ')} onRetry={list.reload} /> : null}
      {list.data && shown === 0 ? (
        <EmptyState
          testID="saved-empty"
          art={<Sticker name="prop-notebook-ribbon" size={120} />}
          title={tab === 'lessons' ? 'ยังไม่มีบทเรียนที่บันทึกไว้' : 'ยังไม่มีข้อสอบที่บันทึกไว้'}
          description={tab === 'lessons' ? 'กด "บันทึก" ที่หัวบทเรียน แล้วบทนั้นจะมาอยู่ที่นี่' : 'กด "บันทึก" ที่ข้อสอบในหน้าเฉลย แล้วข้อนั้นจะมาอยู่ที่นี่'}
          action={<Button href="/kru" variant="honey" label="ไปหน้าแรก" />}
        />
      ) : null}
      {tab === 'lessons' && lessons.length ? (
        <View className="gap-3" testID="saved-lessons">
          {visibleLessons.map((l) => (
            <Card key={l.lessonId} tone="white" size="box" className="gap-3" testID={`saved-lesson-${l.lessonId}`}>
              <View className="gap-0.5">
                <Text variant="caption" tone="muted">
                  {where(catalog, l.partId, l.subjectId)}
                </Text>
                <Text variant="h4">{l.title}</Text>
              </View>
              <View className="flex-row items-center justify-between gap-3">
                <Button href={`/kru/lesson?id=${l.lessonId}`} variant="dark" size="sm" label="เปิดบทเรียน" icon={<ArrowRight size={16} color="#FFFFFF" />} />
                <SaveButton kind="lesson" id={l.lessonId} />
              </View>
            </Card>
          ))}
        </View>
      ) : null}
      {tab === 'questions' && questions.length ? (
        <View className="gap-4" testID="saved-questions">
          {visibleQuestions.map((q, i) => (
            <NumberedQuestion key={q.questionId} n={i + 1} question={q.question} choice={null} review={q.review} savable />
          ))}
        </View>
      ) : null}
      {remaining > 0 ? (
        <Button
          block
          variant="outline"
          label={`แสดงเพิ่ม (${Math.min(SAVED_PAGE_SIZE, remaining)} จากอีก ${remaining} รายการ)`}
          onPress={() => setShownCount((n) => n + SAVED_PAGE_SIZE)}
          testID="saved-more"
        />
      ) : null}
    </KruPage>
  );
}
