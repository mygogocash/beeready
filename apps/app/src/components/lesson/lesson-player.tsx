import {
  type AnswerInput,
  type ExamInfo,
  type Question,
  nextCombo,
  scoreAnswers,
  xpFor,
} from '@beeready/shared';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { AnswerCard, type AnswerState, QuestionBody } from '@/components/question';
import { ReportSheet } from '@/components/report-sheet';
import { Button, IconButton, Screen, Sheet } from '@/components/ui';
import { type LocalResult, newId, recordResult } from '@/lib/store';

import { FeedbackPanel } from './feedback-panel';
import type { LessonSet } from './lesson-set';
import { LessonSummary } from './lesson-summary';
import { LessonTopBar } from './top-bar';
import { Txt } from './txt';
import { useLessonKeys } from './use-lesson-keys';

function cardState(i: number, choice: number | null, checked: boolean, answerIndex: number): AnswerState {
  if (!checked) return i === choice ? 'selected' : 'idle';
  if (i === choice) return i === answerIndex ? 'correct' : 'wrong';
  if (i === answerIndex) return 'reveal';
  return 'dim';
}

/**
 * Practice mode: one question at a time, Check, feedback, Continue; then the summary.
 * The result is recorded once, from the last Continue press (an event, so strict-mode double
 * rendering cannot repeat it; a ref also guards double taps).
 */
export function LessonPlayer({
  set,
  exam,
  questions,
  onAgain,
}: {
  set: LessonSet;
  exam: ExamInfo;
  questions: readonly Question[];
  onAgain: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [choice, setChoice] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const [combo, setCombo] = useState(0);
  const [answers, setAnswers] = useState<AnswerInput[]>([]);
  const [hintOpen, setHintOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [result, setResult] = useState<LocalResult | null>(null);

  const startedAt = useRef(Date.now());
  const shownAt = useRef(Date.now());
  const recorded = useRef(false);

  const total = questions.length;
  const q = questions[index]!;
  const isLast = index + 1 >= total;
  const correct = checked && choice === q.answerIndex;

  const select = (i: number) => {
    if (checked || i < 0 || i >= q.choices.length) return;
    setChoice(i);
  };

  const check = () => {
    if (checked || choice === null) return;
    const ok = choice === q.answerIndex;
    setAnswers((a) => [...a, { questionId: q.id, choice, timeMs: Date.now() - shownAt.current }]);
    setCombo((c) => nextCombo(c, ok));
    setChecked(true);
  };

  const finish = () => {
    if (recorded.current) return;
    recorded.current = true;
    const score = scoreAnswers(new Map(questions.map((x) => [x.id, x])), answers);
    const finishedAt = Date.now();
    const r: LocalResult = {
      id: newId(),
      kind: set.kind,
      examId: exam.id,
      setId: set.setId,
      title: set.title,
      startedAt: startedAt.current,
      finishedAt,
      durationSec: Math.max(1, Math.round((finishedAt - startedAt.current) / 1000)),
      xp: xpFor(set.kind, score),
      score,
    };
    recordResult(r);
    setResult(r);
  };

  const next = () => {
    if (!checked) return;
    if (isLast) return finish();
    setIndex((i) => i + 1);
    setChoice(null);
    setChecked(false);
    setHintOpen(false);
    shownAt.current = Date.now();
  };

  const requestClose = () => {
    // Nothing answered yet: nothing to lose, leave at once.
    if (answers.length === 0 && choice === null) router.dismissTo('/');
    else setLeaveOpen(true);
  };

  useLessonKeys((key) => {
    if (result || reportOpen || leaveOpen) return false;
    if (key >= '1' && key <= '9') {
      const i = Number(key) - 1;
      if (checked || i >= q.choices.length) return false;
      select(i);
      return true;
    }
    if (key === 'Enter') {
      if (checked) next();
      else if (choice !== null) check();
      else return false;
      return true;
    }
    return false;
  });

  if (result) return <LessonSummary set={set} result={result} questions={questions} onAgain={onAgain} />;

  return (
    <Screen
      header={<LessonTopBar done={index + (checked ? 1 : 0)} total={total} combo={combo} onClose={requestClose} />}
      footer={
        checked ? (
          <FeedbackPanel
            key={q.id}
            question={q}
            correct={correct}
            index={index}
            combo={combo}
            isLast={isLast}
            onContinue={next}
            onReport={() => setReportOpen(true)}
          />
        ) : (
          <Button testID="check-button" size="lg" label="ตรวจคำตอบ" disabled={choice === null} onPress={check} />
        )
      }
    >
      <View className="gap-5 pt-3 md:pt-6">
        <View className="flex-row items-center gap-2">
          <View className="rounded-full bg-honey-100 px-3 py-0.5">
            <Txt className="text-xs font-bold text-honey-700">ข้อสอบตัวอย่าง</Txt>
          </View>
          <Txt numberOfLines={1} className="flex-1 text-sm text-ink-500">
            ข้อ {index + 1}/{total} · {set.title}
          </Txt>
          {q.hint && !checked ? (
            <IconButton
              testID="hint-button"
              accessibilityLabel={hintOpen ? 'ซ่อนคำใบ้' : 'ดูคำใบ้'}
              accessibilityState={{ expanded: hintOpen }}
              onPress={() => setHintOpen((v) => !v)}
              className={hintOpen ? 'bg-honey-100' : ''}
            >
              <Icon name="bulb" size={22} color={hintOpen ? '#B37F00' : '#3C4460'} />
            </IconButton>
          ) : null}
          <IconButton testID="flag-button" accessibilityLabel="แจ้งปัญหาข้อนี้" onPress={() => setReportOpen(true)}>
            <Icon name="flag" size={20} color="#687089" />
          </IconButton>
        </View>

        <QuestionBody question={q} />

        {q.hint && hintOpen ? (
          <View testID="hint-callout" className="flex-row gap-2 rounded-2xl border border-honey-200 bg-honey-50 px-4 py-3">
            <Icon name="bulb" size={20} color="#B37F00" />
            <Txt className="flex-1 text-sm text-ink-900">{q.hint}</Txt>
          </View>
        ) : null}

        <View className="gap-3" accessibilityRole="radiogroup">
          {q.choices.map((text, i) => (
            <AnswerCard
              key={`${q.id}-${i}`}
              index={i}
              text={text}
              state={cardState(i, choice, checked, q.answerIndex)}
              disabled={checked}
              onPress={() => select(i)}
            />
          ))}
        </View>
      </View>

      <ReportSheet questionId={q.id} visible={reportOpen} onClose={() => setReportOpen(false)} />

      <Sheet kind="dialog" visible={leaveOpen} onClose={() => setLeaveOpen(false)} testID="leave-dialog" label="ออกจากบทเรียน">
        <View className="gap-4">
          <Txt className="text-xl font-bold text-navy-900">ออกจากบทเรียนไหม</Txt>
          <Txt className="text-base text-ink-700">ข้อที่ทำไปในรอบนี้จะไม่ถูกบันทึก</Txt>
          <View className="gap-2">
            <Button testID="leave-cancel" label="เรียนต่อ" onPress={() => setLeaveOpen(false)} />
            <Button
              testID="leave-confirm"
              variant="plain"
              label="ออกจากบทเรียน"
              onPress={() => {
                setLeaveOpen(false);
                router.dismissTo('/');
              }}
            />
          </View>
        </View>
      </Sheet>
    </Screen>
  );
}
