import { type KruLessonInfo, type KruLessonTier, kruSubject } from '@beeready/shared';
import { View } from 'react-native';

import { Card, InView, LinkCard, Pill, StatusTag, Text } from '@/components/bee';
import { TILE_WIDTH } from '@/components/kru/deck-pick';
import { useKruCatalog } from '@/lib/kru-hooks';

const TIER_LABEL: Record<KruLessonTier, string> = {
  prestudy: 'ปูพื้นฐาน',
  textbook: 'ตำราเต็ม',
  atlas: 'แผนภาพสรุป',
};

/** Lesson card (design option 4, white, the same everywhere): subject, title, one line, and one of two states: เรียนแล้ว (green) or ยังไม่ได้เรียน (outline). Never faded. */
export function LessonCard({
  lesson,
  understanding,
  wide,
  highlightMajor,
  hideTier,
}: {
  /** The list is grouped by type: the heading already says it. */
  hideTier?: boolean;
  lesson: KruLessonInfo;
  understanding: number | null;
  wide?: boolean;
  highlightMajor?: boolean;
}) {
  const { catalog } = useKruCatalog();
  const subject = kruSubject(catalog, lesson.subjectId);
  const body = (
    <View className={`flex-1 gap-1.5 ${wide ? 'p-3.5 md:p-5' : 'p-5'}`}>
      <View className="flex-row flex-wrap items-center gap-1.5">
        <Text variant="caption" tone="muted">
          {subject?.shortTitle}
        </Text>
        {lesson.tier && !hideTier ? (
          <Pill tone="cream" testID={`lesson-tier-${lesson.id}`}>
            <Text variant="caption" weight="bold">
              {TIER_LABEL[lesson.tier]}
            </Text>
          </Pill>
        ) : null}
        {highlightMajor ? (
          <Pill tone="honey" testID={`lesson-major-${lesson.id}`}>
            <Text variant="caption" weight="bold">
              ★ วิชาเอกของคุณ
            </Text>
          </Pill>
        ) : null}
      </View>
      <Text variant="h4" numberOfLines={wide ? 3 : undefined}>{lesson.title}</Text>
      <View className="flex-1">
        <Text variant="small" numberOfLines={!wide ? 3 : lesson.title.length > 24 ? 1 : 2}>
          {lesson.description.trim() === lesson.title.trim() ? '' : lesson.description}
        </Text>
      </View>
      {/* Status sits on the bottom line of every card in a row; a 1-line description leaves blank space above it (L, 13:57). */}
      <View className="mt-2 md:mt-3">
        {understanding !== null ? <StatusTag status="ok" label="เรียนแล้ว" /> : <StatusTag status="neutral" label="ยังไม่ได้เรียน" />}
      </View>
    </View>
  );
  // Fit-content height on phones (L, 2026-12-20: no unused space); desktop keeps the even 220px cards.
  // wide = the All lessons grid: 2 small cards per row on phones (L pick 5B), 3 on iPad upright, 4 on iPad sideways and desktop.
  const width = wide ? TILE_WIDTH : 'w-[236px] md:w-[260px]';
  // Grid: one height for every card. Rows elsewhere: cards stretch to the tallest one.
  const cls = wide ? 'h-[206px] w-full md:h-[208px]' : `${width} flex-1 md:min-h-[220px]`;
  const card = lesson.ready ? (
    <LinkCard href={`/kru/lesson?id=${lesson.id}`} tone="white" size="box" padded={false} className={cls} testID={`lesson-card-${lesson.id}`} accessibilityLabel={lesson.title}>
      {body}
    </LinkCard>
  ) : (
    <Card tone="white" size="box" padded={false} className={cls} testID={`lesson-card-${lesson.id}`}>
      {body}
    </Card>
  );
  // The grid card rises in as it scrolls into view on touch screens (swipe rows do this in EdgeRow).
  return wide ? <InView className={width}>{card}</InView> : card;
}
