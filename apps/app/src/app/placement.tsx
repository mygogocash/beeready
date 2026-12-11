import {
  type AnswerInput,
  type AttemptScore,
  type ExamInfo,
  type Question,
  placementUnlocks,
  scoreAnswers,
  xpFor,
} from '@beeready/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { Pill } from '@/components/onboarding/pill';
import { PlacementResult } from '@/components/onboarding/placement-result';
import { AnswerCard, QuestionBody } from '@/components/question';
import { Button, ErrorState, IconButton, Loading, ProgressBar, Screen, Sheet, T } from '@/components/ui';
import { findSubject, getExam, loadQuestions, subjectsOf, useAsync } from '@/lib/content';
import { newId, recordResult, saveProfile, useStore } from '@/lib/store';

/**
 * Placement quiz (/placement): 10 questions across the subjects, no per-question feedback. The
 * score unlocks leading units per subject (placementUnlocks), then the level is shown.
 */
export default function Placement() {
  const hydrated = useStore((s) => s.hydrated);
  const examId = useStore((s) => s.profile?.examId);
  const exam = getExam(examId);
  const ids = exam.placement ?? [];
  const questions = useAsync(hydrated ? `placement:${exam.id}` : null, () => loadQuestions(exam, ids));

  if (!hydrated || questions.status === 'loading') {
    return (
      <Screen scroll={false}>
        <Loading label="กำลังเตรียมแบบวัดระดับ…" />
      </Screen>
    );
  }
  if (questions.status === 'error' || questions.data.length === 0) {
    return (
      <Screen header={<CloseRow />}>
        <ErrorState
          message={questions.status === 'error' ? questions.message : 'ยังไม่มีแบบวัดระดับสำหรับการสอบนี้'}
          onRetry={questions.retry}
        />
      </Screen>
    );
  }
  return <Quiz exam={exam} questions={questions.data} />;
}

function CloseRow({ onClose = () => router.dismissTo('/') }: { onClose?: () => void }) {
  return (
    <View className="min-h-14 flex-row items-center">
      <IconButton accessibilityLabel="ปิด" testID="placement-close" onPress={onClose} className="-ml-2">
        <Icon name="close" size={24} color="#14224A" />
      </IconButton>
    </View>
  );
}

type Finished = { score: AttemptScore; unlocked: Record<string, number> };

function Quiz({ exam, questions }: { exam: ExamInfo; questions: Question[] }) {
  const [startedAt] = useState(() => Date.now());
  const [shownAt, setShownAt] = useState(startedAt);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<AnswerInput[]>([]);
  const [choice, setChoice] = useState<number | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [done, setDone] = useState<Finished | null>(null);

  const total = questions.length;
  const q = questions[Math.min(index, total - 1)];
  const isLast = index === total - 1;

  const finish = (all: AnswerInput[]) => {
    const finishedAt = Date.now();
    const score = scoreAnswers(new Map(questions.map((x) => [x.id, x])), all);
    recordResult({
      id: newId(),
      kind: 'placement',
      examId: exam.id,
      setId: 'placement',
      title: 'วัดระดับ',
      startedAt,
      finishedAt,
      durationSec: Math.max(1, Math.round((finishedAt - startedAt) / 1000)),
      xp: xpFor('placement', score),
      score,
    });
    const unlocked = placementUnlocks(subjectsOf(exam), score.bySubject);
    saveProfile({ startMode: 'placement', unlocked, placementPct: score.pct });
    setDone({ score, unlocked });
  };

  const answer = (picked: number | null) => {
    const now = Date.now();
    const all = [...answers, { questionId: q.id, choice: picked, timeMs: now - shownAt }];
    if (isLast) {
      finish(all);
      return;
    }
    setAnswers(all);
    setChoice(null);
    setShownAt(now);
    setIndex(index + 1);
  };

  if (done) {
    return (
      <Screen
        testID="placement-done-screen"
        footer={
          <Button
            testID="placement-done"
            size="lg"
            label="ไปที่บทเรียน"
            onPress={() => router.dismissTo('/')}
            className="md:min-h-16"
          />
        }
        className="pt-4 md:pt-10"
      >
        <PlacementResult exam={exam} score={done.score} unlocked={done.unlocked} />
      </Screen>
    );
  }

  const subject = findSubject(exam, q.subjectId);
  const close = () => (answers.length > 0 || choice !== null ? setConfirmClose(true) : router.dismissTo('/'));

  return (
    <>
      <Screen
        // A new ScrollView per question, so every question starts at the top.
        key={q.id}
        testID="placement-quiz"
        header={
          <View className="gap-1 pb-1">
            <View className="min-h-14 flex-row items-center gap-3">
              <IconButton accessibilityLabel="ปิด" testID="placement-close" onPress={close} className="-ml-2">
                <Icon name="close" size={24} color="#14224A" />
              </IconButton>
              <ProgressBar value={index / total} testID="placement-progress" />
              <T className="text-sm font-bold text-navy-800" testID="placement-count">
                ข้อ {index + 1}/{total}
              </T>
            </View>
          </View>
        }
        footer={
          <View className="flex-row items-center gap-3">
            <Button
              testID="placement-skip"
              variant="plain"
              label="ข้าม / ไม่แน่ใจ"
              onPress={() => answer(null)}
              textClassName="text-sm md:text-base"
            />
            <Button
              testID="placement-next"
              size="lg"
              label={isLast ? 'ดูผล' : 'ถัดไป'}
              disabled={choice === null}
              onPress={() => choice !== null && answer(choice)}
              className="flex-1 md:min-h-16"
            />
          </View>
        }
        className="gap-5 pt-2 md:pt-6"
      >
        <View className="flex-row flex-wrap items-center gap-2">
          <Pill label="วัดระดับ" tone="honey" icon="target" />
          {subject ? <Pill label={subject.shortTitle} tone="navy" /> : null}
          <Pill label="ข้อสอบตัวอย่าง" tone="plain" testID="sample-chip" />
        </View>
        <QuestionBody question={q} />
        <View className="gap-3" accessibilityRole="radiogroup">
          {q.choices.map((text, i) => (
            <AnswerCard
              key={i}
              index={i}
              text={text}
              state={choice === i ? 'selected' : 'idle'}
              onPress={() => setChoice(i)}
            />
          ))}
        </View>
      </Screen>
      <Sheet visible={confirmClose} onClose={() => setConfirmClose(false)} kind="dialog" label="ออกจากแบบวัดระดับ" testID="placement-leave">
        <View className="gap-4">
          <T className="text-xl font-bold text-navy-900">ออกจากแบบวัดระดับ?</T>
          <T className="text-ink-700">คำตอบที่ทำไว้จะไม่ถูกบันทึก กลับมาวัดระดับใหม่ได้จากแท็บ ฉัน</T>
          <View className="gap-2">
            <Button label="ทำต่อ" onPress={() => setConfirmClose(false)} testID="placement-stay" />
            <Button variant="ghost" label="ออก" onPress={() => router.dismissTo('/')} testID="placement-leave-confirm" />
          </View>
        </View>
      </Sheet>
    </>
  );
}
