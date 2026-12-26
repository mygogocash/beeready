import type { KruLessonInfo } from '@beeready/shared';

/**
 * The lessons of a ภาค, told apart the way the landing page counts them: `main` are the lessons ("22 บทเรียน"),
 * the rest are reading aids (PreStudy, textbooks, diagram book) and are counted on their own.
 * `first` is the ภาค ก file made to be read before any lesson; it leads the list.
 */
export function splitLessons(lessons: readonly KruLessonInfo[]): { first: KruLessonInfo | null; main: KruLessonInfo[]; extras: KruLessonInfo[] } {
  const sorted = [...lessons].sort((a, b) => a.order - b.order);
  const extras = sorted.filter((l) => l.tier);
  return {
    first: extras.find((l) => l.partId === 'a' && l.tier === 'prestudy' && l.ready) ?? null,
    main: sorted.filter((l) => !l.tier),
    extras,
  };
}

/** The lesson to open next: the read-first file, then the lessons in order. Null once every one is learnt. */
export function nextLesson(lessons: readonly KruLessonInfo[], learnt: (id: string) => boolean): KruLessonInfo | null {
  const { first, main } = splitLessons(lessons);
  return [...(first ? [first] : []), ...main].find((l) => l.ready && !learnt(l.id)) ?? null;
}

/** The lesson that helps most after a test: the one for the weakest topic. Null when no topic was missed or none has a lesson. */
export function lessonForWeakest<T extends { topicId: string; correct: number; total: number }>(
  topics: readonly T[],
  lessons: readonly KruLessonInfo[],
): { lesson: KruLessonInfo; topic: T } | null {
  const { main } = splitLessons(lessons);
  const missed = topics
    .filter((t) => t.total > 0 && t.correct < t.total)
    // Lowest share right first; on a tie, the topic with more questions.
    .sort((a, b) => a.correct / a.total - b.correct / b.total || b.total - a.total);
  for (const topic of missed) {
    const lesson = main.find((l) => l.ready && l.topicIds.includes(topic.topicId));
    if (lesson) return { lesson, topic };
  }
  return null;
}
