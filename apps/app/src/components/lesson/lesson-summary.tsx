import { type AnswerReveal, type Question, UNIT_PASS_PCT, starsFor } from '@beeready/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { Bee } from '@/components/mascot';
import type { BeeMood } from '@/components/mascot.types';
import { CHOICE_LETTERS } from '@/components/question';
import { Button, Card, ProgressBar, Screen } from '@/components/ui';
import type { LocalResult } from '@/lib/store';
import { useStore } from '@/lib/store';

import type { LessonSet } from './lesson-set';
import { RichTxt, Txt } from './txt';

function moodFor(pct: number): { mood: BeeMood; title: string; line: string } {
  if (pct >= 80) return { mood: 'cheer', title: 'ยอดเยี่ยมมาก!', line: 'แม่นยำสุด ๆ รักษาจังหวะนี้ไว้นะ' };
  if (pct >= 50) return { mood: 'happy', title: 'ทำได้ดี!', line: 'มาถูกทางแล้ว ทบทวนข้อที่พลาดอีกนิดจะยิ่งแม่น' };
  return { mood: 'think', title: 'ไม่เป็นไร ค่อย ๆ ไป', line: 'ข้อที่ผิดคือสิ่งที่ได้เรียนรู้ ทบทวนแล้วลองใหม่ได้เลย' };
}

/** End of a lesson or drill. The result is already recorded (store summary is up to date). */
export function LessonSummary({
  set,
  result,
  questions,
  reveals,
  onAgain,
}: {
  set: LessonSet;
  result: LocalResult;
  questions: readonly Question[];
  /** Answers and explanations the server revealed during the lesson. */
  reveals: ReadonlyMap<string, AnswerReveal>;
  onAgain: () => void;
}) {
  const streak = useStore((s) => s.summary.streak.current);
  const todayQuestions = useStore((s) => s.summary.today.questions);
  const dailyGoal = useStore((s) => s.profile?.dailyGoal ?? 20);
  const [answersOpen, setAnswersOpen] = useState(false);

  const { xp } = result;
  // A practice result is scored on the device from the checks, so it always has a score.
  const score = result.score!;
  const isUnit = set.kind === 'lesson';
  const passed = score.pct >= UNIT_PASS_PCT;
  const stars = starsFor(score.pct);
  const face = moodFor(score.pct);
  const byId = new Map(questions.map((q) => [q.id, q]));
  const wrong = score.answers.filter((a) => !a.correct);
  const goalDone = todayQuestions >= dailyGoal;

  return (
    <Screen
      testID="lesson-summary"
      footer={<Button testID="summary-done" size="lg" label="เสร็จสิ้น" onPress={() => router.dismissTo('/')} />}
    >
      <View className="items-center gap-2 pt-6 md:pt-10">
        <View className="max-w-full rounded-full bg-navy-50 px-3 py-0.5">
          <Txt numberOfLines={1} className="text-xs font-bold text-navy-700">
            {set.subjectTitle ? `${set.subjectTitle} · ${set.title}` : set.title}
          </Txt>
        </View>
        <Bee mood={face.mood} size={132} />
        <Txt accessibilityRole="header" className="text-center text-2xl font-bold text-navy-900">
          {face.title}
        </Txt>
        <Txt className="text-center text-base text-ink-700">{face.line}</Txt>
        <View
          testID="summary-streak"
          className="mt-1 flex-row items-center gap-1.5 rounded-full border border-honey-300 bg-honey-100 py-1 pl-3 pr-4"
        >
          <Icon name="flame" size={18} color="#DB9D00" />
          <Txt className="text-base font-bold text-honey-700">ต่อเนื่อง {streak} วัน</Txt>
        </View>
      </View>

      {isUnit ? (
        <View className="mt-4 items-center gap-1" testID="summary-stars" accessibilityLabel={`ได้ ${stars} ดาว จาก 3`}>
          <View className="flex-row gap-2">
            {[0, 1, 2].map((i) => (
              <Icon key={i} name="star" size={40} color={i < stars ? '#F5B400' : '#E6E8EF'} filled />
            ))}
          </View>
          <Txt className={`text-center text-sm font-bold ${passed ? 'text-ok-700' : 'text-ink-700'}`}>
            {passed ? 'ผ่านบทนี้แล้ว' : `ต้องได้อย่างน้อย ${UNIT_PASS_PCT}% เพื่อปลดล็อกบทถัดไป`}
          </Txt>
        </View>
      ) : null}

      <View className="mt-5 flex-row gap-2 md:gap-3">
        <Stat
          testID="summary-accuracy"
          icon="target"
          value={`${score.pct}%`}
          caption={`ความแม่นยำ · ถูก ${score.correct}/${score.total} ข้อ`}
        />
        <Stat testID="summary-xp" icon="bolt" value={`+${xp} XP`} caption="แต้มที่ได้รับ" />
      </View>

      <Card className="mt-3 gap-2" testID="summary-goal">
        <View className="flex-row items-center justify-between gap-2">
          <Txt className="text-base font-bold text-navy-900">เป้าหมายวันนี้</Txt>
          <Txt className="text-sm font-bold text-navy-700">
            {Math.min(todayQuestions, dailyGoal)}/{dailyGoal} ข้อ
          </Txt>
        </View>
        {/* ProgressBar is flex-1: give it a row so it takes the width, not the height. */}
        <View className="flex-row">
          <ProgressBar value={dailyGoal > 0 ? todayQuestions / dailyGoal : 0} barClassName={goalDone ? 'bg-ok-500' : 'bg-honey-400'} />
        </View>
        <Txt className="text-sm text-ink-500">
          {goalDone ? 'ครบเป้าหมายวันนี้แล้ว เก่งมาก' : `อีก ${dailyGoal - todayQuestions} ข้อจะครบเป้าหมายวันนี้`}
        </Txt>
      </Card>

      <View className="mt-4 gap-2">
        {wrong.length > 0 ? (
          <>
            {/* The mistakes are in the review queue already: redo them now, with feedback. */}
            <Button
              testID="summary-review"
              variant="honey"
              icon={<Icon name="refresh" size={18} color="#0C1633" />}
              label={`ทบทวนข้อที่ผิด (${wrong.length})`}
              onPress={() => router.push(`/review?ids=${wrong.map((a) => a.questionId).join(',')}`)}
            />
            <Button
              testID="summary-answers"
              variant="ghost"
              label={answersOpen ? 'ซ่อนเฉลยข้อที่ผิด' : 'ดูเฉลยข้อที่ผิด'}
              accessibilityState={{ expanded: answersOpen }}
              onPress={() => setAnswersOpen((v) => !v)}
            />
          </>
        ) : null}
        {!isUnit || !passed ? (
          <Button
            testID="summary-again"
            variant="plain"
            icon={<Icon name="refresh" size={18} color="#1B2852" />}
            label={isUnit ? 'ลองบทนี้อีกครั้ง' : 'ฝึกอีกชุด'}
            onPress={onAgain}
          />
        ) : null}
      </View>

      {answersOpen ? (
        <View className="mt-2 gap-3" testID="summary-review-list">
          {wrong.map((a) => {
            const q = byId.get(a.questionId);
            const r = reveals.get(a.questionId);
            if (!q || !r) return null;
            return (
              <Card key={a.questionId} className="gap-2">
                <RichTxt text={q.prompt} className="text-base font-bold text-navy-900" />
                {a.choice !== null ? (
                  <Txt className="text-sm text-bad-700">
                    คำตอบของคุณ: {CHOICE_LETTERS[a.choice]}. {q.choices[a.choice]}
                  </Txt>
                ) : null}
                <Txt className="text-sm font-bold text-ok-700">
                  คำตอบที่ถูก: {CHOICE_LETTERS[r.answerIndex]}. {q.choices[r.answerIndex]}
                </Txt>
                <RichTxt text={r.explanation} className="text-sm text-ink-700" />
              </Card>
            );
          })}
        </View>
      ) : null}
    </Screen>
  );
}

function Stat({
  icon,
  value,
  caption,
  testID,
}: {
  icon: 'target' | 'bolt';
  value: string;
  caption: string;
  testID: string;
}) {
  return (
    <View testID={testID} className="flex-1 items-center gap-1 rounded-3xl border border-ink-100 bg-white px-2 py-4">
      <View className="h-9 w-9 items-center justify-center rounded-full bg-honey-100">
        <Icon name={icon} size={20} color="#DB9D00" />
      </View>
      <Txt className="text-center text-3xl font-bold text-navy-900">{value}</Txt>
      <Txt className="text-center text-xs text-ink-500">{caption}</Txt>
    </View>
  );
}
