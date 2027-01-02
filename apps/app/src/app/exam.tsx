import {
  type ExamInfo,
  type MockInfo,
  type QuestionPack,
  deadlineFrom,
  elapsedSeconds,
  remainingSeconds,
} from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, type ScrollViewInstance, View } from 'react-native';

import { LeaveDialog, SubmitDialog, TimeUpDialog } from '@/components/exam/exam-dialogs';
import { ExamIntro } from '@/components/exam/exam-intro';
import { ExamTimer } from '@/components/exam/exam-timer';
import { FlagGlyph, QuestionGrid, examCounts } from '@/components/exam/question-grid';
import { type ExamSession, clearSession, newSession, readSession, sessionStillMine, writeSession } from '@/components/exam/session';
import { Icon } from '@/components/icons';
import { MascotSay } from '@/components/mascot-say';
import { AnswerCard, QuestionBody } from '@/components/question';
import { Button, Card, Chip, ErrorState, IconButton, Loading, ProgressBar, Screen, Sheet, T } from '@/components/ui';
import { findMock, getExam, loadPack, subjectsOf, useAsync } from '@/lib/content';
import { useAppFonts } from '@/lib/fonts';
import { useLayout } from '@/lib/layout';
import { track } from '@/lib/analytics';
import { getState, newId, recordResult, useStore } from '@/lib/store';

/**
 * Mock exam (/exam?id=mock-1): timed, no feedback until submit, like the OCSC e-Exam. The pack has no
 * answers: the submitted set is scored on the server, and /results shows the score once it is in.
 */
export default function ExamScreen() {
  useAppFonts();
  const params = useLocalSearchParams<{ id?: string }>();
  const hydrated = useStore((s) => s.hydrated);
  const examId = useStore((s) => s.profile?.examId);
  const exam = getExam(examId ?? undefined);
  const id = typeof params.id === 'string' && params.id ? params.id : undefined;
  const mock = id ? findMock(exam, id) : exam.mocks?.[0];
  const pack = useAsync(mock ? mock.pack : null, () => loadPack(mock!.pack));

  if (!mock) {
    return (
      <Screen>
        <View className="flex-1 justify-center gap-5 py-10">
          <MascotSay mood="think">ไม่พบชุดข้อสอบนี้</MascotSay>
          <Button label="กลับหน้าฝึก" onPress={leave} />
        </View>
      </Screen>
    );
  }
  if (!hydrated || pack.status === 'loading') {
    return (
      <Screen>
        <Loading label="กำลังเตรียมข้อสอบ…" />
      </Screen>
    );
  }
  if (pack.status === 'error') {
    return (
      <Screen>
        <ErrorState message={pack.message} onRetry={pack.retry} />
      </Screen>
    );
  }
  return <MockExam exam={exam} mock={mock} pack={pack.data} />;
}

type Phase = 'checking' | 'intro' | 'running' | 'timeup';
type Dialog = null | 'grid' | 'submit' | 'leave';

/** Back to the practice tab: pops the stack when it is there, replaces otherwise (never stacks tabs twice). */
function leave() {
  router.dismissTo('/practice');
}

function MockExam({ exam, mock, pack }: { exam: ExamInfo; mock: MockInfo; pack: QuestionPack }) {
  const questions = pack.questions;
  const subjects = subjectsOf(exam);
  const limitSec = pack.timeLimitSec ?? mock.minutes * 60;

  const [phase, setPhase] = useState<Phase>('checking');
  const [session, setSession] = useState<ExamSession | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  // The running exam renders only after mount (it needs localStorage), so the width is known here.
  // One grid at a time keeps the grid-cell testIDs unique: side panel on tablet, sheet on phone.
  const { isTablet } = useLayout();
  const sessionRef = useRef<ExamSession | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const finishedRef = useRef(false);
  const enteredAtRef = useRef(Date.now());
  const resultHrefRef = useRef<string | null>(null);
  const userId = useStore((s) => s.user?.id ?? null);
  const hydrated = useStore((s) => s.hydrated);
  const currentIndex = session?.current ?? 0;

  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [currentIndex]);

  // Resume a saved exam (reload, or coming back after leaving), otherwise show the intro. When
  // another account has taken over this tab, the exam on screen is dropped first (it is not this
  // account's), and the account's own saved exam, if any, is resumed instead of the intro.
  useEffect(() => {
    if (!hydrated || finishedRef.current) return;
    const cur = sessionRef.current;
    if (cur && !sessionStillMine(cur, userId)) {
      sessionRef.current = null;
      setSession(null);
      setDialog(null);
    }
    if (sessionRef.current) return;
    const saved = readSession(mock.id, pack, userId);
    if (saved && !(Date.now() >= saved.deadline && saved.answers.every((a) => a === null))) {
      sessionRef.current = saved;
      enteredAtRef.current = Date.now();
      setSession(saved);
      setPhase('running');
    } else {
      // An expired exam with nothing answered is simply dropped.
      if (saved) clearSession(mock.id);
      setPhase('intro');
    }
  }, [mock.id, pack, hydrated, userId]);

  // A running exam belongs to the account that started it. If that account is deleted (here or in
  // another tab) or another account takes over this tab, the exam is dropped: nothing more of it is
  // saved, resumed or submitted under the account that follows.
  const abandon = useCallback(() => {
    sessionRef.current = null;
    finishedRef.current = false;
    setSession(null);
    setDialog(null);
    setPhase('intro');
  }, []);
  useEffect(() => {
    const verifyOwner = () => {
      const cur = sessionRef.current;
      if (cur && !finishedRef.current && !sessionStillMine(cur, getState().user?.id ?? null)) abandon();
    };
    verifyOwner();
    if (Platform.OS !== 'web') return;
    window.addEventListener('storage', verifyOwner);
    return () => window.removeEventListener('storage', verifyOwner);
  }, [userId, abandon]);

  const update = useCallback(
    (fn: (s: ExamSession) => ExamSession) => {
      const cur = sessionRef.current;
      if (!cur || finishedRef.current) return;
      if (!sessionStillMine(cur, getState().user?.id ?? null)) {
        abandon();
        return;
      }
      const next = fn(cur);
      if (next === cur) return;
      sessionRef.current = next;
      setSession(next);
      writeSession(mock.id, next);
    },
    [mock.id, abandon],
  );

  const start = () => {
    const startedAt = Date.now();
    const s = newSession(pack, startedAt, deadlineFrom(startedAt, limitSec / 60), getState().user?.id ?? null);
    finishedRef.current = false;
    sessionRef.current = s;
    enteredAtRef.current = startedAt;
    writeSession(mock.id, s);
    setSession(s);
    setPhase('running');
    track('mock_start', { mock: mock.id });
  };

  const goTo = useCallback(
    (index: number) =>
      update((s) => {
        const target = Math.min(questions.length - 1, Math.max(0, index));
        if (target === s.current) return s;
        const t = Date.now();
        const times = s.times.slice();
        times[s.current] = (times[s.current] ?? 0) + Math.max(0, t - enteredAtRef.current);
        enteredAtRef.current = t;
        return { ...s, current: target, times };
      }),
    [update, questions.length],
  );

  const choose = useCallback(
    (choice: number | null) =>
      update((s) => {
        const answers = s.answers.slice();
        // Tapping the selected choice again clears it.
        answers[s.current] = choice === null || answers[s.current] === choice ? null : choice;
        return { ...s, answers };
      }),
    [update],
  );

  const toggleFlag = useCallback(
    () =>
      update((s) => {
        const flags = s.flags.slice();
        flags[s.current] = !flags[s.current];
        return { ...s, flags };
      }),
    [update],
  );

  const finish = useCallback(
    (reason: 'submit' | 'timeup') => {
      const s = sessionRef.current;
      if (!s || finishedRef.current) return;
      if (!sessionStillMine(s, getState().user?.id ?? null)) {
        abandon();
        return;
      }
      // A timeout ends only a session whose deadline has passed (guards a same-render account switch).
      if (reason === 'timeup' && remainingSeconds(s.deadline, Date.now()) > 0) return;
      finishedRef.current = true;
      const t = Date.now();
      const end = Math.min(t, s.deadline);
      const times = s.times.slice();
      times[s.current] = (times[s.current] ?? 0) + Math.max(0, Math.min(t, s.deadline) - enteredAtRef.current);
      const answers = questions.map((q, i) => ({ questionId: q.id, choice: s.answers[i] ?? null, timeMs: times[i] ?? 0 }));
      const attemptId = newId();
      // Scored on the server: the result has no score until the response arrives (or, offline, until
      // the queued set is sent).
      const analyticsOwner = s.analyticsOwner ?? s.owner;
      recordResult(
        {
          id: attemptId,
          kind: 'mock',
          examId: exam.id,
          setId: mock.id,
          title: mock.title,
          startedAt: s.startedAt,
          finishedAt: end,
          durationSec: elapsedSeconds(s.startedAt, end, limitSec),
          xp: 0,
          score: null,
          timeLimitSec: limitSec,
          // Its score is counted for the account that originally started it (analytics),
          // even after Google linking reassigns `owner` so the learner can resume the draft.
          ...(analyticsOwner ? { userId: analyticsOwner } : {}),
        },
        answers,
      );
      clearSession(mock.id);
      const href = `/results?id=${attemptId}`;
      setDialog(null);
      if (reason === 'timeup') {
        resultHrefRef.current = href;
        setPhase('timeup');
      } else {
        router.replace(href);
      }
    },
    [exam.id, limitSec, mock.id, mock.title, questions, abandon],
  );

  const handleTimeUp = useCallback(() => finish('timeup'), [finish]);

  useEffect(() => {
    if (isTablet) setDialog((d) => (d === 'grid' ? null : d));
  }, [isTablet]);

  useEffect(() => {
    if (phase !== 'timeup') return;
    const timer = setTimeout(() => resultHrefRef.current && router.replace(resultHrefRef.current), 2200);
    return () => clearTimeout(timer);
  }, [phase]);

  // Desktop keyboard: ←/→ move between questions, 1-4 pick a choice.
  useEffect(() => {
    if (Platform.OS !== 'web' || phase !== 'running' || dialog) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const cur = sessionRef.current;
      if (!cur) return;
      if (e.key === 'ArrowRight') goTo(cur.current + 1);
      else if (e.key === 'ArrowLeft') goTo(cur.current - 1);
      else if (/^[1-5]$/.test(e.key)) {
        const i = Number(e.key) - 1;
        if (i < (questions[cur.current]?.choices.length ?? 0)) choose(i);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, dialog, goTo, choose, questions]);

  if (phase === 'checking') {
    return (
      <Screen>
        <Loading label="กำลังเตรียมข้อสอบ…" />
      </Screen>
    );
  }
  if (phase === 'intro' || !session) {
    return (
      <ExamIntro exam={exam} mock={mock} pack={pack} subjects={subjects} limitSec={limitSec} onStart={start} onClose={leave} />
    );
  }

  const index = session.current;
  const question = questions[index]!;
  const subject = subjects.find((s) => s.id === question.subjectId);
  const answer = session.answers[index] ?? null;
  const flagged = !!session.flags[index];
  const counts = examCounts(session.answers, session.flags);
  const isLast = index === questions.length - 1;

  const jumpAndClose = (i: number) => {
    goTo(i);
    setDialog(null);
  };

  const grid = (
    <QuestionGrid
      questions={questions}
      subjects={subjects}
      answers={session.answers}
      flags={session.flags}
      current={index}
      onJump={jumpAndClose}
    />
  );

  return (
    <Screen
      width="wide"
      scroll={false}
      testID="exam-screen"
      header={
        <View className="gap-2 pb-3 pt-2">
          <View className="flex-row items-center gap-2">
            <IconButton testID="exam-close" accessibilityLabel="ออกจากการสอบ" onPress={() => setDialog('leave')}>
              <Icon name="close" />
            </IconButton>
            <LiveExamTimer deadline={session.deadline} total={limitSec} active={phase === 'running'} onExpire={handleTimeUp} />
            <View className="flex-1" />
            <IconButton
              testID="exam-grid-button"
              accessibilityLabel="ดูข้อสอบทั้งหมด"
              onPress={() => setDialog('grid')}
              className="border-2 border-ink-100 bg-white md:hidden"
            >
              <Icon name="grid" size={20} />
            </IconButton>
            <Button testID="exam-submit" label="ส่งคำตอบ" className="px-4" onPress={() => setDialog('submit')} />
          </View>
          <View className="flex-row items-center gap-2">
            <T testID="exam-position" className="font-bold text-navy-900">{`ข้อ ${index + 1}/${questions.length}`}</T>
            <T className="text-ink-300">·</T>
            <T testID="exam-subject" numberOfLines={1} className="flex-1 text-sm text-ink-700">
              {subject?.shortTitle ?? question.subjectId}
            </T>
            <Chip label="ข้อสอบตัวอย่าง" />
          </View>
          <View className="flex-row items-center gap-2">
            <ProgressBar value={counts.answered / questions.length} barClassName="bg-navy-800" />
            <T className="text-xs text-ink-500">{`ตอบแล้ว ${counts.answered}`}</T>
          </View>
        </View>
      }
      footer={
        <View className="flex-row items-center gap-2 md:mr-[344px]">
          <NavButton testID="exam-prev" dir="prev" disabled={index === 0} onPress={() => goTo(index - 1)} />
          <Pressable
            testID="exam-flag"
            accessibilityRole="button"
            accessibilityLabel={flagged ? 'เอาเครื่องหมายออก' : 'ทำเครื่องหมายไว้ทวน'}
            accessibilityState={{ selected: flagged }}
            onPress={toggleFlag}
            className={`min-h-12 min-w-12 flex-row items-center justify-center gap-1.5 rounded-2xl border-2 px-3 ${
              flagged ? 'border-honey-400 bg-honey-100' : 'border-ink-100 bg-white active:bg-navy-50'
            }`}
          >
            <FlagGlyph active={flagged} />
            <T className={`hidden text-sm font-bold md:flex ${flagged ? 'text-honey-700' : 'text-ink-700'}`}>
              {flagged ? 'ทำเครื่องหมายแล้ว' : 'ทำเครื่องหมาย'}
            </T>
          </Pressable>
          <NavButton testID="exam-next" dir="next" disabled={isLast} onPress={() => goTo(index + 1)} />
        </View>
      }
    >
      <View className="flex-1 md:flex-row md:gap-6">
        <ScrollView ref={scrollRef} className="flex-1" contentContainerClassName="gap-4 pb-8 pt-1">
          {flagged ? (
            <View className="flex-row items-center gap-1.5 self-start rounded-full bg-honey-100 px-3 py-0.5">
              <Icon name="flag" size={14} color="#B37F00" filled />
              <T className="text-xs font-bold text-honey-700">ทำเครื่องหมายไว้ทวน</T>
            </View>
          ) : null}
          <QuestionBody question={question} />
          <View className="gap-3" accessibilityRole="radiogroup">
            {question.choices.map((c, i) => (
              <AnswerCard key={i} index={i} text={c} state={answer === i ? 'selected' : 'idle'} onPress={() => choose(i)} />
            ))}
          </View>
          {answer !== null ? (
            <Pressable
              testID="exam-clear"
              accessibilityRole="button"
              onPress={() => choose(null)}
              className="min-h-11 justify-center self-start rounded-xl px-2 active:bg-navy-50"
            >
              <T className="text-sm font-bold text-navy-700 underline">ล้างคำตอบข้อนี้</T>
            </Pressable>
          ) : null}
          {isLast ? (
            <Card className="gap-3 bg-navy-50">
              <T className="font-bold text-navy-900">ข้อสุดท้ายแล้ว</T>
              <T className="text-sm text-ink-700">
                {counts.unanswered
                  ? `ยังไม่ได้ตอบ ${counts.unanswered} ข้อ ดูได้จากตารางข้อสอบ หรือกดส่งคำตอบเมื่อพร้อม`
                  : 'ตอบครบแล้ว ทวนข้อที่ทำเครื่องหมายไว้ แล้วกดส่งคำตอบได้เลย'}
              </T>
              <Button variant="primary" label="ตรวจและส่งคำตอบ" onPress={() => setDialog('submit')} testID="exam-finish" />
            </Card>
          ) : null}
        </ScrollView>

        {/* Tablet: the grid is always on the right. */}
        <View className="hidden w-80 pb-4 md:flex">
          {isTablet ? (
            <ScrollView className="flex-1" contentContainerClassName="pb-2">
              <Card className="gap-3 p-4">
                <T className="font-bold text-navy-900">ข้อสอบทั้งหมด</T>
                {grid}
              </Card>
            </ScrollView>
          ) : null}
        </View>
      </View>

      <Sheet visible={dialog === 'grid' && !isTablet} onClose={() => setDialog(null)} testID="grid-sheet" label="ข้อสอบทั้งหมด">
        <View className="gap-4">
          <View className="flex-row items-center justify-between">
            <T className="text-xl font-bold text-navy-900">ข้อสอบทั้งหมด</T>
            <IconButton testID="grid-close" accessibilityLabel="ปิด" onPress={() => setDialog(null)}>
              <Icon name="close" />
            </IconButton>
          </View>
          <ScrollView style={{ maxHeight: 520 }}>{grid}</ScrollView>
        </View>
      </Sheet>

      <LiveSubmitDialog
        visible={dialog === 'submit'}
        deadline={session.deadline}
        answers={session.answers}
        flags={session.flags}
        onConfirm={() => finish('submit')}
        onCancel={() => setDialog(null)}
        onJump={jumpAndClose}
      />
      <LeaveDialog visible={dialog === 'leave'} onStay={() => setDialog(null)} onLeave={leave} />
      <TimeUpDialog
        visible={phase === 'timeup'}
        onContinue={() => resultHrefRef.current && router.replace(resultHrefRef.current)}
      />
    </Screen>
  );
}

function useDeadlineSeconds(deadline: number, active: boolean, onExpire?: () => void): number {
  const [remaining, setRemaining] = useState(() => remainingSeconds(deadline, Date.now()));
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const expiredRef = useRef<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      const next = remainingSeconds(deadline, Date.now());
      setRemaining(next);
      if (next <= 0 && expiredRef.current !== deadline) {
        expiredRef.current = deadline;
        onExpireRef.current?.();
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    if (Platform.OS === 'web') document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      if (Platform.OS === 'web') document.removeEventListener('visibilitychange', tick);
    };
  }, [deadline, active]);
  return remaining;
}

function LiveExamTimer({ deadline, total, active, onExpire }: { deadline: number; total: number; active: boolean; onExpire: () => void }) {
  const remaining = useDeadlineSeconds(deadline, active, onExpire);
  return <ExamTimer remaining={remaining} total={total} />;
}

function LiveSubmitDialog({
  visible,
  deadline,
  answers,
  flags,
  onConfirm,
  onCancel,
  onJump,
}: {
  visible: boolean;
  deadline: number;
  answers: readonly (number | null)[];
  flags: readonly boolean[];
  onConfirm: () => void;
  onCancel: () => void;
  onJump: (index: number) => void;
}) {
  const remaining = useDeadlineSeconds(deadline, visible);
  return (
    <SubmitDialog
      visible={visible}
      answers={answers}
      flags={flags}
      remaining={remaining}
      onConfirm={onConfirm}
      onCancel={onCancel}
      onJump={onJump}
    />
  );
}

function NavButton({
  dir,
  disabled,
  onPress,
  testID,
}: {
  dir: 'prev' | 'next';
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  const next = dir === 'next';
  const color = next ? '#FFFFFF' : '#14224A';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={next ? 'ข้อถัดไป' : 'ข้อก่อนหน้า'}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-12 flex-1 flex-row items-center justify-center gap-1 rounded-2xl px-3 ${
        next ? 'bg-navy-800 active:bg-navy-900' : 'border-2 border-ink-100 bg-white active:bg-navy-50'
      } ${disabled ? 'opacity-40' : ''}`}
    >
      {next ? null : <Icon name="chevron-left" size={20} color={color} />}
      <T className={`font-bold ${next ? 'text-white' : 'text-navy-800'}`}>{next ? 'ถัดไป' : 'ก่อนหน้า'}</T>
      {next ? <Icon name="chevron-right" size={20} color={color} /> : null}
    </Pressable>
  );
}
