import { KRU_CATALOG, type KruPartId, attemptPct, kruPart, lessonsOf } from '@beeready/shared';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Tabs } from '@/components/bee';

import { LessonCard } from '@/components/kru/lesson-card';
import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { PartBanner } from '@/components/kru/part-banner';
import { kruApi } from '@/lib/kru-api';
import { useKruData } from '@/lib/kru-hooks';

/** All lessons of a part, with the subject filter and counts ("All 12 · English 4 · …"). */
export default function AllLessons() {
  const { part: partParam } = useLocalSearchParams<{ part?: string }>();
  const part = kruPart(KRU_CATALOG, partParam ?? 'a') ?? kruPart(KRU_CATALOG, 'a')!;
  const [filter, setFilter] = useState('all');
  const lessons = useKruData(() => kruApi.lessons());
  const analysis = useKruData(() => kruApi.analysis());
  const all = lessonsOf(KRU_CATALOG, part.id as KruPartId);
  const shown = filter === 'all' ? all : all.filter((l) => l.subjectId === filter);
  const latest = analysis.data?.latestFull[part.id] ?? null;
  return (
    <KruPage testID="kru-lessons">
      <BackLink href={`/kru/part?id=${part.id}`} label="Back" />
      <PartBanner partId={part.id} latestPct={latest ? attemptPct(latest) : null} />
      <SectionTitle title="All Lessons" sub={`บทเรียนทั้งหมดของ ${part.title}`} />
      <Tabs
        testID="lesson-tabs"
        items={[{ id: 'all', label: 'All', count: all.length }, ...part.subjects.map((x) => ({ id: x.id, label: x.shortTitle, count: all.filter((l) => l.subjectId === x.id).length }))]}
        value={filter}
        onChange={setFilter}
      />
      <View className="flex-row flex-wrap gap-5 md:gap-6">
        {shown.map((l) => (
          <LessonCard key={l.id} wide lesson={l} understanding={lessons.data?.understanding[l.id] ?? null} />
        ))}
      </View>
    </KruPage>
  );
}
