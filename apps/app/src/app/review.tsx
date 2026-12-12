import { REVIEW_SET_MAX, type ReviewSchedule, formatThaiDate } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { LessonPlayer } from '@/components/lesson/lesson-player';
import type { LessonSet } from '@/components/lesson/lesson-set';
import { Bee } from '@/components/mascot';
import { Button, ErrorState, IconButton, Loading, Screen, T } from '@/components/ui';
import { getExam, loadAnyQuestions, packPathOf, useAsync } from '@/lib/content';
import { fetchReviewQueue, sendPending, useStore } from '@/lib/store';

/**
 * /review: a mistake review, played like practice (feedback after each answer).
 * - no query: today's due questions from the server's queue (GET /api/review, at most 20);
 * - ?ids=a,b,c: these questions (a results page's "ทบทวนข้อที่ผิด (n)": one attempt's mistakes).
 * Each answer is checked with GET /api/check, so a review needs the network like a lesson. The end
 * screen counts the questions learned; the set is recorded as a "review" attempt, which moves the
 * questions on in the server's queue.
 * A round starts only once the sets done before it are on the server (the last round, the lesson
 * whose mistakes these are), so the queue and the schedules it reads are current.
 */
const NOT_SENT = 'pending_not_sent';
const UNAVAILABLE = 'คำถามอาจได้รับการอัปเดตหรือออกจากรายการทบทวนแล้ว';
export default function ReviewScreen() {
  const params = useLocalSearchParams<{ ids?: string }>();
  const hydrated = useStore((s) => s.hydrated);
  const examId = useStore((s) => s.profile?.examId);
  const exam = getExam(examId ?? undefined);
  // The static HTML has no query string: read it only after hydration (same first paint).
  const asked = useMemo(() => (hydrated ? parseIds(params.ids) : null), [hydrated, params.ids]);
  /** A later round from the end screen: this session's mistakes again, or the next due questions. */
  const [round, setRound] = useState<{ n: number; ids: string[] | null }>({ n: 0, ids: null });
  const wanted = round.n > 0 ? round.ids : asked;

  const key = hydrated ? `review:${round.n}:${wanted ? wanted.join(',') : 'due'}` : null;
  const load = useAsync(key, async () => {
    if (!(await sendPending())) throw new Error(NOT_SENT);
    // The due questions (or the ones asked for) with their schedules, for the end screen. The
    // questions are loaded inside the queue read, so a sync meanwhile makes both be read again.
    const { queue, prepared: questions } = await fetchReviewQueue(wanted ?? undefined, (q) => {
      if (!wanted) return loadAnyQuestions(exam, q.questionIds);
      // Practice feedback is always available. For mock questions, the schedule also confirms
      // that the user has been shown the current version.
      const queued = new Set(q.items.map((item) => item.questionId));
      return loadAnyQuestions(exam, wanted.filter((id) => packPathOf(exam, id) || queued.has(id)));
    });
    return { queue, questions, unavailable: wanted ? wanted.length - questions.length : 0 };
  });

  const data = load.status === 'ready' ? load.data : null;
  const set = useMemo<LessonSet | null>(() => {
    if (!data) return null;
    const { queue, questions } = data;
    const due = new Map<string, ReviewSchedule>(
      queue.items.map((i) => [i.questionId, { step: i.step, dueDay: i.dueDay, learned: i.learned }]),
    );
    return {
      key: key ?? 'review',
      kind: 'review',
      setId: 'review',
      title: 'ทบทวนข้อที่ผิด',
      load: async () => questions,
      pick: (pool) => pool.slice(),
      due,
    };
  }, [data, key]);

  if (!hydrated) return <Frame><Loading /></Frame>;
  if (load.status === 'error') return <Problem message={reviewErrorText(load.message)} onRetry={load.retry} />;
  if (!data || !set) return <Frame><Loading label="กำลังเตรียมข้อทบทวน…" /></Frame>;
  const { questions, queue, unavailable } = data;
  if (questions.length === 0) return <Empty nextDueDay={queue.nextDueDay} unavailable={unavailable > 0} />;

  return (
    <LessonPlayer
      key={round.n}
      set={set}
      exam={exam}
      questions={questions}
      notice={unavailable > 0 ? `ข้าม ${unavailable} ข้อที่ทบทวนไม่ได้ในรอบนี้ ${UNAVAILABLE}` : undefined}
      onAgain={(result) => {
        const wrong = result.score?.answers.filter((a) => !a.correct).map((a) => a.questionId) ?? [];
        setRound((r) => ({ n: r.n + 1, ids: wrong.length ? wrong : null }));
      }}
      onMore={() => setRound((r) => ({ n: r.n + 1, ids: null }))}
    />
  );
}

/** "a,b,c" → distinct IDs (at most REVIEW_SET_MAX); null when the query names none. */
function parseIds(raw: string | string[] | undefined): string[] | null {
  const text = Array.isArray(raw) ? raw.join(',') : raw;
  if (!text) return null;
  const ids = [...new Set(text.split(',').map((s) => s.trim()).filter((s) => /^[A-Za-z0-9_-]{1,40}$/.test(s)))];
  return ids.length ? ids.slice(0, REVIEW_SET_MAX) : null;
}

/** Offline (fetch failed) or a server error, in the lesson's wording. */
function reviewErrorText(message: string): string {
  if (message === NOT_SENT) return 'ยังบันทึกผลที่ทำไว้ไม่สำเร็จ ต่อเน็ตแล้วลองอีกครั้ง';
  if (/fetch|network|load failed/i.test(message)) return 'ยังไม่ได้เชื่อมต่ออินเทอร์เน็ต ต่อเน็ตแล้วลองอีกครั้ง';
  return 'โหลดข้อทบทวนไม่สำเร็จ ลองอีกครั้ง';
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <Screen
      header={
        <View className="flex-row items-center pt-2">
          <IconButton testID="review-close" accessibilityLabel="กลับหน้าหลัก" onPress={() => router.dismissTo('/')} className="-ml-2">
            <Icon name="close" size={24} color="#3C4460" />
          </IconButton>
        </View>
      }
    >
      {children}
    </Screen>
  );
}

function Problem({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Frame>
      <View className="items-center pt-8" testID="review-error">
        <Bee mood="think" size={112} />
        <ErrorState message={message} onRetry={onRetry} />
        <Button testID="review-home" variant="plain" label="กลับหน้าหลัก" onPress={() => router.dismissTo('/')} />
      </View>
    </Frame>
  );
}

function Empty({ nextDueDay, unavailable }: { nextDueDay: string | null; unavailable: boolean }) {
  return (
    <Frame>
      <View className="items-center gap-3 pt-8" testID="review-empty">
        <Bee mood="cheer" size={112} />
        <T className="text-center text-xl font-bold text-navy-900">
          {unavailable ? 'ข้อที่เลือกไว้ทบทวนไม่ได้ในตอนนี้' : 'ไม่มีข้อที่ต้องทบทวนตอนนี้'}
        </T>
        <T className="text-center text-ink-700">
          {unavailable
            ? UNAVAILABLE
            : nextDueDay ? `รอบทบทวนถัดไป ${formatThaiDate(nextDueDay)}` : 'ข้อที่ตอบผิดจะกลับมาให้ทบทวนที่นี่'}
        </T>
        <Button testID="review-home" label="กลับหน้าหลัก" onPress={() => router.dismissTo('/')} className="mt-2 self-stretch" />
      </View>
    </Frame>
  );
}
