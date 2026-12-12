import {
  type AnswerInput,
  type AnswerReveal,
  type ExamInfo,
  type Question,
  nextCombo,
  scoreAnswers,
  xpFor,
} from '@beeready/shared';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { ApiError } from '@/lib/api';
import { revealInScroll } from '@/lib/scroll';

import { Icon } from '@/components/icons';
import { AnswerCard, type AnswerState, QuestionBody } from '@/components/question';
import { ReportSheet } from '@/components/report-sheet';
import { Button, IconButton, Screen, Sheet } from '@/components/ui';
import { type LocalResult, checkAnswer, newId, recordResult } from '@/lib/store';

import { FeedbackPanel } from './feedback-panel';
import type { LessonSet } from './lesson-set';
import { LessonSummary } from './lesson-summary';
import { ReviewSummary } from './review-summary';
import { LessonTopBar } from './top-bar';
import { Txt } from './txt';
import { useLessonKeys } from './use-lesson-keys';

function cardState(i: number, choice: number | null, reveal: AnswerReveal | undefined): AnswerState {
  if (!reveal) return i === choice ? 'selected' : 'idle';
  if (i === choice) return i === reveal.answerIndex ? 'correct' : 'wrong';
  if (i === reveal.answerIndex) return 'reveal';
  return 'dim';
}

function checkErrorText(e: unknown): string {
  if (e instanceof ApiError && e.status === 429) return 'ตรวจถี่เกินไป รอสักครู่แล้วลองอีกครั้ง';
  if (e instanceof ApiError) return 'ตรวจคำตอบไม่สำเร็จ ลองอีกครั้ง';
  return 'ยังไม่ได้เชื่อมต่ออินเทอร์เน็ต ต่อเน็ตแล้วกดตรวจอีกครั้ง';
}

/**
 * Practice mode: one question at a time, Check, feedback, Continue; then the summary.
 * Lessons, drills and mistake reviews all play here (a review ends on ReviewSummary).
 * The packs carry no answers: Check asks the server (GET /api/check) for this one answer, and the
 * reveals are kept to score the set at the end and to review the wrong answers.
 * The result is recorded once, from the last Continue press (an event, so strict-mode double
 * rendering cannot repeat it; a ref also guards double taps).
 */
export function LessonPlayer({
  set,
  exam,
  questions,
  notice,
  onAgain,
  onMore,
}: {
  set: LessonSet;
  exam: ExamInfo;
  questions: readonly Question[];
  notice?: string;
  /** "Again" from the summary, with the result just recorded (a review replays its mistakes). */
  onAgain: (result: LocalResult) => void;
  /** Reviews: start the next round of the due queue from the end screen. */
  onMore?: () => void;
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
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [reveals, setReveals] = useState<ReadonlyMap<string, AnswerReveal>>(new Map());

  const startedAt = useRef(Date.now());
  const shownAt = useRef(Date.now());
  const recorded = useRef(false);

  const total = questions.length;
  const q = questions[index]!;
  const isLast = index + 1 >= total;
  const reveal = checked ? reveals.get(q.id) : undefined;
  const correct = !!reveal && choice === reveal.answerIndex;
  const isReview = set.kind === 'review';

  // The footer grows when the feedback panel (or a check error) appears, which shortens the
  // scrolling area above it: keep the chosen answer in view, never under the panel.
  useEffect(() => {
    if (choice === null || (!checked && !checkError)) return;
    const frame = requestAnimationFrame(() => revealInScroll(`choice-${choice}`));
    return () => cancelAnimationFrame(frame);
  }, [checked, checkError, choice]);

  const select = (i: number) => {
    if (checked || checking || i < 0 || i >= q.choices.length) return;
    setChoice(i);
    setCheckError(null);
  };

  const check = async () => {
    if (checked || checking || choice === null) return;
    const timeMs = Date.now() - shownAt.current;
    setChecking(true);
    setCheckError(null);
    try {
      const res = await checkAnswer(q.id, choice);
      setReveals((m) => new Map(m).set(q.id, { answerIndex: res.answerIndex, explanation: res.explanation }));
      setAnswers((a) => [...a, { questionId: q.id, choice, timeMs }]);
      setCombo((c) => nextCombo(c, res.correct));
      setChecked(true);
    } catch (e) {
      setCheckError(checkErrorText(e));
    } finally {
      setChecking(false);
    }
  };

  const finish = () => {
    if (recorded.current) return;
    recorded.current = true;
    // Every answered question was checked, so its reveal holds the answer the server scores against.
    const key = new Map(
      questions.flatMap((x) => {
        const r = reveals.get(x.id);
        return r ? [[x.id, { ...x, answerIndex: r.answerIndex }] as const] : [];
      }),
    );
    const score = scoreAnswers(key, answers);
    const finishedAt = Date.now();
    // Reviews keep this round's schedules, so the due count stays right while the set waits to upload.
    const due = set.due;
    const reviewSchedules = due && Object.fromEntries(questions.filter((x) => due.has(x.id)).map((x) => [x.id, due.get(x.id)!]));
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
      review: Object.fromEntries(reveals),
      ...(reviewSchedules ? { reviewSchedules } : {}),
    };
    recordResult(r, answers);
    setResult(r);
  };

  const next = () => {
    if (!checked) return;
    if (isLast) return finish();
    setIndex((i) => i + 1);
    setChoice(null);
    setChecked(false);
    setCheckError(null);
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
      if (checked || checking || i >= q.choices.length) return false;
      select(i);
      return true;
    }
    if (key === 'Enter') {
      if (checked) next();
      else if (choice !== null && !checking) void check();
      else return false;
      return true;
    }
    return false;
  });

  if (result) {
    return isReview ? (
      <ReviewSummary set={set} result={result} onAgain={() => onAgain(result)} onMore={onMore} />
    ) : (
      <LessonSummary set={set} result={result} questions={questions} reveals={reveals} onAgain={() => onAgain(result)} />
    );
  }

  return (
    <Screen
      header={<LessonTopBar done={index + (checked ? 1 : 0)} total={total} combo={combo} onClose={requestClose} />}
      footer={
        checked && reveal ? (
          <FeedbackPanel
            key={q.id}
            question={q}
            reveal={reveal}
            correct={correct}
            index={index}
            combo={combo}
            isLast={isLast}
            onContinue={next}
            onReport={() => setReportOpen(true)}
          />
        ) : (
          <View className="gap-2">
            {checkError ? (
              <View testID="check-error" accessibilityLiveRegion="polite" className="flex-row items-center gap-2 rounded-2xl bg-bad-50 px-3 py-2">
                <Icon name="info" size={18} color="#A12F2F" />
                <Txt className="flex-1 text-sm text-bad-700">{checkError}</Txt>
              </View>
            ) : null}
            <Button
              testID="check-button"
              size="lg"
              label={checking ? 'กำลังตรวจ…' : 'ตรวจคำตอบ'}
              busy={checking}
              disabled={choice === null}
              onPress={() => void check()}
            />
          </View>
        )
      }
    >
      <View className="gap-5 pt-3 md:pt-6">
        {index === 0 && notice ? (
          <Txt testID="lesson-notice" className="rounded-2xl bg-honey-50 px-4 py-3 text-sm text-ink-700">{notice}</Txt>
        ) : null}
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
              state={cardState(i, choice, reveal)}
              disabled={checked || checking}
              onPress={() => select(i)}
            />
          ))}
        </View>
      </View>

      <ReportSheet questionId={q.id} visible={reportOpen} onClose={() => setReportOpen(false)} />

      <Sheet
        kind="dialog"
        visible={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        testID="leave-dialog"
        label={isReview ? 'ออกจากการทบทวน' : 'ออกจากบทเรียน'}
      >
        <View className="gap-4">
          <Txt className="text-xl font-bold text-navy-900">{isReview ? 'ออกจากการทบทวนไหม' : 'ออกจากบทเรียนไหม'}</Txt>
          <Txt className="text-base text-ink-700">
            {isReview ? 'ข้อที่ทบทวนไปในรอบนี้จะไม่ถูกบันทึก ข้อที่ผิดยังรอให้ทบทวนอยู่' : 'ข้อที่ทำไปในรอบนี้จะไม่ถูกบันทึก'}
          </Txt>
          <View className="gap-2">
            <Button testID="leave-cancel" label={isReview ? 'ทบทวนต่อ' : 'เรียนต่อ'} onPress={() => setLeaveOpen(false)} />
            <Button
              testID="leave-confirm"
              variant="plain"
              label={isReview ? 'ออกจากการทบทวน' : 'ออกจากบทเรียน'}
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
