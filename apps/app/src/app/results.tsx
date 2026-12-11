import { type Question, formatThaiDate, bangkokDay, judgeExam } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { ReviewCard, ScoreCard, SubjectsCard, TopicsCard, WeakCard } from '@/components/exam/results-parts';
import { Toast } from '@/components/exam/toast';
import { Icon } from '@/components/icons';
import { MascotSay } from '@/components/mascot-say';
import { Button, IconButton, Loading, Screen, T } from '@/components/ui';
import { findMock, getExam, loadPack, loadQuestions, subjectsOf, useAsync } from '@/lib/content';
import { shareText } from '@/lib/share';
import { useStore } from '@/lib/store';

/** Pops back to home (or replaces when home is not in the stack); replace('/') would stack a second tabs screen. */
const goHome = () => router.dismissTo('/');

/** Results of a finished mock exam (/results?id=<attemptId>), read from the local store. */
export default function ResultsScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const hydrated = useStore((s) => s.hydrated);
  const result = useStore((s) => (id ? s.results[id] : undefined));
  const [toast, setToast] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const exam = getExam(result?.examId);
  const subjects = subjectsOf(exam);
  const mock = result ? findMock(exam, result.setId) : undefined;
  const questionIds = result ? result.score.answers.map((a) => a.questionId) : [];
  const review = useAsync<ReadonlyMap<string, Question>>(result ? `${result.id}` : null, async () => {
    const list = mock ? (await loadPack(mock.pack)).questions : await loadQuestions(exam, questionIds);
    return new Map(list.map((q) => [q.id, q]));
  });

  if (!hydrated) {
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  }

  if (!result) {
    return (
      <Screen
        footer={<Button testID="results-home" size="lg" label="กลับหน้าหลัก" onPress={goHome} />}
      >
        <View testID="results-missing" className="flex-1 justify-center gap-4 py-10">
          <MascotSay mood="think">ไม่พบผลสอบนี้ในเครื่องนี้</MascotSay>
          <T className="text-center text-ink-700">ผลสอบจะเก็บไว้ในเครื่องที่ใช้ทำข้อสอบ ลองเปิดจากเครื่องเดิม หรือทำชุดใหม่ได้เลย</T>
        </View>
      </Screen>
    );
  }

  const judged = result.exam ?? (result.kind === 'mock' ? judgeExam(result.score, subjects) : null);

  const showToast = (message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  };

  const onShare = async () => {
    if (sharing) return;
    setSharing(true);
    const { correct, total, pct } = result.score;
    const what = result.kind === 'mock' ? 'ข้อสอบเสมือนจริง ก.พ. ภาค ก' : result.title;
    const outcome = await shareText({
      title: 'BeeReady',
      text: `ฉันทำ${what} ได้ ${correct}/${total} (${pct}%) บน BeeReady 🐝`,
    });
    setSharing(false);
    if (outcome === 'copied') showToast('คัดลอกลิงก์แล้ว');
    else if (outcome === 'failed') showToast('แชร์ไม่สำเร็จ ลองอีกครั้งนะ');
  };

  return (
    <View className="flex-1">
      <Screen
        width="wide"
        testID="results-screen"
        header={
          <View className="flex-row items-center gap-2 py-2">
            <IconButton testID="results-close" accessibilityLabel="ปิด" onPress={goHome}>
              <Icon name="close" />
            </IconButton>
            <View className="flex-1">
              <T className="text-lg font-bold text-navy-900" numberOfLines={1}>
                {result.kind === 'mock' ? 'ผลสอบจำลอง' : 'ผลการฝึก'}
              </T>
              <T className="text-xs text-ink-500" numberOfLines={1}>
                {`${result.title} · ${formatThaiDate(bangkokDay(result.finishedAt))}`}
              </T>
            </View>
          </View>
        }
        footer={<Button testID="results-home" size="lg" label="กลับหน้าหลัก" onPress={goHome} className="md:mx-auto md:w-[420px]" />}
      >
        <View className="gap-5 pt-1 md:flex-row md:items-start md:gap-6">
          <View className="gap-5 md:flex-1">
            <ScoreCard result={result} judged={judged} onShare={onShare} sharing={sharing} />
            {judged ? <SubjectsCard judged={judged} subjects={subjects} /> : null}
          </View>
          <View className="gap-5 md:flex-1">
            <WeakCard
              exam={exam}
              byTopic={result.score.byTopic}
              onPractise={(topicIds) => router.push(`/lesson?topics=${topicIds.join(',')}`)}
            />
            <TopicsCard exam={exam} byTopic={result.score.byTopic} />
            <ReviewCard
              answers={result.score.answers}
              questions={review.status === 'ready' ? review.data : null}
              status={review.status}
              onRetry={review.retry}
            />
          </View>
        </View>
      </Screen>
      <Toast message={toast} />
    </View>
  );
}
