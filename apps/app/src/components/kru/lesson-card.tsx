import { KRU_CATALOG, type KruLessonInfo, kruSubject } from '@beeready/shared';
import { View } from 'react-native';

import { Card, LinkCard, StatusTag, Text } from '@/components/bee';

/** Lesson card (design option 4, white, the same everywhere): subject, title, one line, and one of two states: เรียนแล้ว (green) or ยังไม่ได้เรียน (outline). Never faded. */
export function LessonCard({ lesson, understanding, wide }: { lesson: KruLessonInfo; understanding: number | null; wide?: boolean }) {
  const subject = kruSubject(KRU_CATALOG, lesson.subjectId);
  const body = (
    <View className="flex-1 gap-1">
      <Text variant="caption" tone="muted">
        {subject?.shortTitle}
      </Text>
      <Text variant="h4">{lesson.title}</Text>
      <Text variant="small" className="flex-1" numberOfLines={3}>
        {lesson.description}
      </Text>
      <View className="mt-3">
        {understanding !== null ? <StatusTag status="ok" label="เรียนแล้ว" /> : <StatusTag status="neutral" label="ยังไม่ได้เรียน" />}
      </View>
    </View>
  );
  const width = wide ? 'w-full sm:w-[48%] lg:w-[23%]' : 'w-[260px]';
  return lesson.ready ? (
    <LinkCard href={`/kru/lesson?id=${lesson.id}`} tone="white" size="box" className={`${width} min-h-[220px]`} testID={`lesson-card-${lesson.id}`} accessibilityLabel={lesson.title}>
      {body}
    </LinkCard>
  ) : (
    <Card tone="white" size="box" className={`${width} min-h-[220px]`} testID={`lesson-card-${lesson.id}`}>
      {body}
    </Card>
  );
}
