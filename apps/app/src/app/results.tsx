import { type Question, formatThaiDate, bangkokDay, judgeExam } from '@beeready/shared';
import type { ReactNode } from 'react';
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
import { track } from '@/lib/analytics';
import { getState, retrySync, useStore } from '@/lib/store';

/** Pops back to home (or replaces when home is not in the stack); replace('/') would stack a second tabs screen. */
const goHome = () => router.dismissTo('/');

/**
 * Results of a finished mock exam (/results?id=<attemptId>), read from the local store. The exam is
 * scored on the server: until its response arrives (or while offline) this shows a waiting state.
 */
export default function ResultsScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const hydrated = useStore((s) => s.hydrated);
  const result = useStore((s) => (id ? s.results[id] : undefined));
  const sync = useStore((s) => s.sync);
  const [toast, setToast] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const exam = getExam(result?.examId);
  const subjects = subjectsOf(exam);
  const mock = result ? findMock(exam, result.setId) : undefined;
  const questionIds = result?.score ? result.score.answers.map((a) => a.questionId) : [];
  const reviewKey = result && (mock || questionIds.length > 0) ? `${result.id}:${mock ? 'mock' : questionIds.length}` : null;
  const review = useAsync<ReadonlyMap<string, Question>>(reviewKey, async () => {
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

  const score = result.score;
  if (!score) {
    return (
      <Waiting>
        {result.rejected ? (
          <View testID="results-rejected" className="gap-4">
            <MascotSay mood="think">ส่งคำตอบชุดนี้ไม่สำเร็จ</MascotSay>
            <T className="text-center text-ink-700">{`ระบบตรวจคำตอบชุดนี้ไม่ได้ (${result.rejected}) ลองทำชุดใหม่ได้เลย`}</T>
          </View>
        ) : sync === 'offline' ? (
          <View testID="results-offline" className="gap-4">
            <MascotSay mood="think">ยังส่งคำตอบไม่ได้</MascotSay>
            <T className="text-center text-ink-700">คำตอบเก็บไว้ในเครื่องแล้ว ต่ออินเทอร์เน็ตแล้วระบบจะตรวจให้ทันที</T>
            <Button testID="results-retry" variant="ghost" label="ลองอีกครั้ง" onPress={() => void retrySync()} />
          </View>
        ) : (
          <Scoring />
        )}
      </Waiting>
    );
  }

  const judged = result.exam ?? (result.kind === 'mock' ? judgeExam(score, subjects) : null);

  const showToast = (message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  };

  const onShare = async () => {
    if (sharing) return;
    const owner = getState().user?.id;
    setSharing(true);
    const { correct, total, pct } = score;
    const what = result.kind === 'mock' ? 'ข้อสอบเสมือนจริง ก.พ. ภาค ก' : result.title;
    const outcome = await shareText({
      title: 'BeeReady',
      text: `ฉันทำ${what} ได้ ${correct}/${total} (${pct}%) บน BeeReady 🐝`,
    });
    setSharing(false);
    if (owner) track('results_share', { kind: result.kind, outcome }, { owner });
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
            <ScoreCard result={result} score={score} judged={judged} onShare={onShare} sharing={sharing} />
            {judged ? <SubjectsCard judged={judged} subjects={subjects} /> : null}
          </View>
          <View className="gap-5 md:flex-1">
            <WeakCard
              exam={exam}
              byTopic={score.byTopic}
              onPractise={(topicIds) => router.push(`/lesson?topics=${topicIds.join(',')}`)}
            />
            <TopicsCard exam={exam} byTopic={score.byTopic} />
            <ReviewCard
              answers={score.answers}
              reveals={result.review ?? {}}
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

/** Scoring takes a moment; if it takes much longer (say, the account is still being set up), a retry. */
function Scoring() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 15_000);
    return () => clearTimeout(t);
  }, []);
  return (
    <View testID="results-scoring" className="gap-4">
      <Loading label="กำลังตรวจคำตอบ…" />
      {slow ? <Button testID="results-retry" variant="ghost" label="ลองอีกครั้ง" onPress={() => void retrySync()} /> : null}
    </View>
  );
}

/** The results screen while the server has not scored the set yet. */
function Waiting({ children }: { children: ReactNode }) {
  return (
    <Screen footer={<Button testID="results-home" size="lg" label="กลับหน้าหลัก" onPress={goHome} />}>
      <View className="flex-1 justify-center py-10">{children}</View>
    </Screen>
  );
}
