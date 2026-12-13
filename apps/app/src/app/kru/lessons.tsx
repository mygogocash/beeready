import { KRU_CATALOG, type KruPartId, attemptPct, kruPart, lessonsOf } from '@beeready/shared';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { LessonCard } from '@/components/kru/lesson-card';
import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { PartBanner } from '@/components/kru/part-banner';
import { T } from '@/components/ui';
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
      <SectionTitle title="All Lessons" />
      <View className="flex-row flex-wrap gap-2">
        {[{ id: 'all', shortTitle: 'All' }, ...part.subjects].map((s) => (
          <Pressable key={s.id} accessibilityRole="tab" accessibilityState={{ selected: filter === s.id }} onPress={() => setFilter(s.id)} className={`rounded-xl border px-4 py-2 ${filter === s.id ? 'border-navy-900 bg-navy-900' : 'border-ink-300'}`}>
            <T className={filter === s.id ? 'text-white' : ''}>
              {s.shortTitle} {s.id === 'all' ? all.length : all.filter((l) => l.subjectId === s.id).length}
            </T>
          </Pressable>
        ))}
      </View>
      <View className="flex-row flex-wrap gap-4">
        {shown.map((l) => (
          <LessonCard key={l.id} lesson={l} understanding={lessons.data?.understanding[l.id] ?? null} />
        ))}
      </View>
    </KruPage>
  );
}
