import { KRU_CATALOG, type KruLessonInfo, kruSubject } from '@beeready/shared';
import { Link } from 'expo-router';
import { View } from 'react-native';

import { T } from '@/components/ui';

/** Lesson card (design option 4, white): subject, title, one line, "ความเข้าใจ" bar. */
export function LessonCard({ lesson, understanding }: { lesson: KruLessonInfo; understanding: number | null }) {
  const subject = kruSubject(KRU_CATALOG, lesson.subjectId);
  const body = (
    <View className="gap-2">
      <T className="text-xs text-ink-500">{subject?.shortTitle}</T>
      <T className="text-lg font-bold">{lesson.title}</T>
      <T className="text-sm text-ink-700">{lesson.description}</T>
      <View className="gap-1">
        <T className="text-xs">ความเข้าใจ {understanding === null ? 'ยังไม่ประเมิน' : `${understanding}%`}</T>
        <View className="h-2 overflow-hidden rounded-full bg-ink-100">
          <View style={{ width: `${understanding ?? 0}%` }} className="h-full bg-navy-900" />
        </View>
      </View>
      {lesson.ready ? null : <T className="text-xs text-ink-500">เร็ว ๆ นี้</T>}
    </View>
  );
  const box = `w-[260px] rounded-3xl border border-ink-900 bg-white p-5 ${lesson.ready ? '' : 'opacity-60'}`;
  return lesson.ready ? (
    <Link href={`/kru/lesson?id=${lesson.id}`} className={box} testID={`lesson-card-${lesson.id}`}>
      {body}
    </Link>
  ) : (
    <View className={box} testID={`lesson-card-${lesson.id}`}>
      {body}
    </View>
  );
}
