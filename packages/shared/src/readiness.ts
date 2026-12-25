export interface TopicStat {
  topicId: string;
  subjectId: string;
  attempts: number;
  correct: number;
}

/** Answers per topic after which its accuracy is fully trusted. */
export const FULL_CONFIDENCE_ANSWERS = 10;

/**
 * Mastery of one topic, 0..1: accuracy scaled by confidence, so two lucky answers do not count as
 * mastery. A topic with no answers is 0.
 */
export function topicMastery(stat: Pick<TopicStat, 'attempts' | 'correct'> | undefined): number {
  if (!stat || stat.attempts <= 0) return 0;
  const accuracy = Math.min(1, Math.max(0, stat.correct / stat.attempts));
  const confidence = Math.min(1, stat.attempts / FULL_CONFIDENCE_ANSWERS);
  return accuracy * confidence;
}

export interface ReadinessSubject {
  id: string;
  fullMarks: number;
  passPct: number;
  topics: readonly { id: string }[];
}

export interface Readiness {
  /** 0-100, weighted by each subject's full marks. */
  pct: number;
  subjects: { subjectId: string; pct: number; passPct: number; onTrack: boolean }[];
}

/**
 * Readiness: the average topic mastery of each subject, weighted by the subject's share of the
 * exam's full marks (ก.พ. ภาค ก: 100 / 50 / 50). Topics never practised count as 0, so readiness
 * grows with both coverage and accuracy. A subject is "on track" when it reaches its pass mark.
 */
export function computeReadiness(subjects: readonly ReadinessSubject[], stats: readonly TopicStat[]): Readiness {
  const byTopic = new Map(stats.map((s) => [s.topicId, s]));
  const totalMarks = subjects.reduce((n, s) => n + s.fullMarks, 0);
  let weighted = 0;
  const out: Readiness['subjects'] = [];
  for (const s of subjects) {
    const masteries = s.topics.map((t) => topicMastery(byTopic.get(t.id)));
    const mastery = masteries.length ? masteries.reduce((a, b) => a + b, 0) / masteries.length : 0;
    const pct = Math.round(mastery * 100 + 1e-9);
    out.push({ subjectId: s.id, pct, passPct: s.passPct, onTrack: pct >= s.passPct });
    if (totalMarks > 0) weighted += (s.fullMarks / totalMarks) * mastery;
  }
  // The epsilon keeps binary floating point from rounding 57.5 down (0.575 * 100 = 57.4999…).
  return { pct: Math.round(weighted * 100 + 1e-9), subjects: out };
}

/**
 * Topics to review: answered at least `minAttempts` times with accuracy under `maxPct`, weakest
 * first (Laplace-smoothed accuracy, so 0/1 is not judged as harshly as 0/10).
 */
export function weakestTopics(
  stats: readonly TopicStat[],
  limit = 3,
  options: { minAttempts?: number; maxPct?: number } = {},
): TopicStat[] {
  const minAttempts = options.minAttempts ?? 1;
  const maxPct = options.maxPct ?? 80;
  const smoothed = (s: TopicStat) => (s.correct + 1) / (s.attempts + 2);
  return stats
    .filter((s) => s.attempts >= minAttempts && (s.correct / s.attempts) * 100 < maxPct)
    .sort((a, b) => smoothed(a) - smoothed(b) || b.attempts - a.attempts || a.topicId.localeCompare(b.topicId))
    .slice(0, limit);
}

/** Rough study time for a set, about one minute per question as in the real exam. */
export function minutesFor(questionCount: number): number {
  return Math.max(1, Math.round(questionCount * 1));
}
