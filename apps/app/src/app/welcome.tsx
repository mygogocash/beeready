import {
  type DailyGoal,
  type PlacementLevel,
  type StartMode,
  bangkokDay,
  isDayKey,
  placementLevel,
} from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { ConsentBanner } from '@/components/consent-banner';
import { Bee } from '@/components/mascot';
import type { BeeMood } from '@/components/mascot.types';
import { Ask } from '@/components/onboarding/ask';
import { StepHeader } from '@/components/onboarding/step-header';
import { DateBody, ExamBody, GoalBody, IntroBody, StartBody } from '@/components/onboarding/steps';
import { Button, Screen } from '@/components/ui';
import { track } from '@/lib/analytics';
import { catalog } from '@/lib/content';
import { saveProfile, useStore } from '@/lib/store';

/**
 * Onboarding (/welcome): one question per screen, the bee asking it, one big bottom button.
 * intro → exam → exam date → start mode → daily goal, then home (or the placement quiz).
 * /welcome?edit=1 (from the Me tab) skips the intro, starts from the saved profile and returns to /me.
 * The PDPA consent banner sits under the bottom button until the learner chooses (it never covers it).
 */

type StepId = 'intro' | 'exam' | 'date' | 'start' | 'goal';

const ASK: Record<StepId, { text: string; mood: BeeMood }> = {
  intro: { text: 'สวัสดี! ฉันชื่อบี จะช่วยเตรียมสอบ ก.พ. ให้พร้อมทีละนิด', mood: 'cheer' },
  exam: { text: 'กำลังเตรียมสอบอะไรอยู่?', mood: 'happy' },
  date: { text: 'สอบวันไหน? บีจะนับวันถอยหลังให้', mood: 'think' },
  start: { text: 'อยากเริ่มแบบไหนดี?', mood: 'think' },
  goal: { text: 'ตั้งเป้าวันละกี่ข้อดี?', mood: 'cheer' },
};

const LEVEL_TH: Record<PlacementLevel, string> = { beginner: 'พื้นฐาน', intermediate: 'กลาง', advanced: 'สูง' };

export default function Welcome() {
  const hydrated = useStore((s) => s.hydrated);
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  // Static render and the hydration pass: a neutral frame (no step yet; edit mode is unknown).
  if (!hydrated) return <NeutralFrame />;
  return <Onboarding editRequested={edit === '1'} />;
}

function NeutralFrame() {
  return (
    <Screen scroll={false} testID="onboarding-loading" bottom={<ConsentBanner />}>
      <View className="flex-1 items-center justify-center">
        <Bee mood="happy" size={96} />
      </View>
    </Screen>
  );
}

function isAvailableExam(examId: string | null | undefined): examId is string {
  return !!examId && catalog.exams.some((e) => e.id === examId && e.available);
}

function Onboarding({ editRequested }: { editRequested: boolean }) {
  const profile = useStore((s) => s.profile);
  // Snapshot at mount: whether this is an edit, and the profile to start from.
  const [initial] = useState(() => ({ edit: editRequested && !!profile, profile }));
  const edit = initial.edit;
  const base = edit ? initial.profile : null;
  const steps: StepId[] = edit ? ['exam', 'date', 'start', 'goal'] : ['intro', 'exam', 'date', 'start', 'goal'];

  const [index, setIndex] = useState(0);
  const [examId, setExamId] = useState<string | null>(isAvailableExam(base?.examId) ? base!.examId : null);
  const [examDate, setExamDate] = useState(base?.examDate ?? '');
  const [dateUnknown, setDateUnknown] = useState(!!base && !base.examDate);
  const [startMode, setStartMode] = useState<StartMode | null>(base?.startMode ?? null);
  // Edit mode: the placement quiz is taken again only when the user picks it in this session.
  const [placementPicked, setPlacementPicked] = useState(false);
  const [goal, setGoal] = useState<DailyGoal>(base?.dailyGoal ?? 20);
  const [nowMs] = useState(() => Date.now());
  const finishing = useRef(false);

  // A profile that arrives while onboarding (e.g. a returning Google user, from the server sync)
  // means there is nothing to set up: go home.
  useEffect(() => {
    if (!edit && profile && !finishing.current) router.dismissTo('/');
  }, [edit, profile]);

  const today = bangkokDay(nowMs);
  const step = steps[Math.min(index, steps.length - 1)];

  // Funnel: each step of first-time onboarding as it is shown (sent only with consent).
  useEffect(() => {
    if (!edit) track('onboarding_step', { step, index });
  }, [edit, step, index]);
  const isLast = index === steps.length - 1;
  const dateError = examDate && isDayKey(examDate) && examDate < today ? 'วันนี้ผ่านไปแล้ว ลองเลือกวันที่ยังมาไม่ถึงนะ' : null;
  const toPlacement = startMode === 'placement' && (!edit || placementPicked);

  const answered =
    step === 'intro' ||
    step === 'goal' ||
    (step === 'exam' && isAvailableExam(examId)) ||
    (step === 'date' && (dateUnknown || (isDayKey(examDate) && !dateError))) ||
    (step === 'start' && startMode !== null);

  const finish = () => {
    if (!examId || !startMode) return;
    finishing.current = true;
    // Only the onboarding answers: in edit mode the earlier placement result (unlocked units,
    // placementPct) stays unless the quiz is taken again, which overwrites it.
    saveProfile({ examId, examDate: dateUnknown ? null : examDate, startMode, dailyGoal: goal });
    if (!edit) {
      track('onboarding_done', { exam: examId, start_mode: startMode, daily_goal: goal, has_exam_date: !dateUnknown && !!examDate });
    }
    if (toPlacement) router.replace('/placement');
    else router.dismissTo(edit ? '/me' : '/');
  };

  const next = () => {
    if (!answered) return;
    if (isLast) finish();
    else setIndex((i) => i + 1);
  };

  const label =
    step === 'intro'
      ? 'เริ่มกันเลย'
      : !isLast
        ? 'ถัดไป'
        : edit
          ? toPlacement
            ? 'บันทึกแล้ววัดระดับ'
            : 'บันทึก'
          : toPlacement
            ? 'เริ่มวัดระดับ'
            : 'เริ่มเรียน';

  let startNote: string | null = null;
  if (edit && initial.profile?.placementPct != null && startMode === 'placement') {
    startNote = placementPicked
      ? 'จะเริ่มแบบวัดระดับใหม่หลังบันทึก ผลใหม่จะแทนผลเดิม'
      : `ใช้ผลวัดระดับเดิม (ระดับ${LEVEL_TH[placementLevel(initial.profile.placementPct)]}) · แตะ “วัดระดับก่อน” เพื่อทำใหม่`;
  } else if (edit && startMode === 'scratch' && initial.profile?.placementPct != null) {
    startNote = 'บทที่ปลดล็อกจากการวัดระดับครั้งก่อนยังอยู่เหมือนเดิม';
  }

  return (
    <Screen
      width="lesson"
      testID={`onboarding-step-${step}`}
      bottom={<ConsentBanner />}
      header={
        <StepHeader
          progress={(index + 1) / steps.length}
          onBack={index > 0 ? () => setIndex((i) => i - 1) : undefined}
          onClose={edit && index === 0 ? () => router.dismissTo('/me') : undefined}
        />
      }
      footer={
        <Button
          testID="onboarding-next"
          size="lg"
          label={label}
          disabled={!answered}
          onPress={next}
          className="md:min-h-16"
        />
      }
      className="gap-6 pt-3 md:gap-8 md:pt-10"
    >
      <Ask key={step} mood={ASK[step].mood} text={ASK[step].text} testID="onboarding-ask" />
      {step === 'intro' ? <IntroBody /> : null}
      {step === 'exam' ? <ExamBody exams={catalog.exams} value={examId} onChange={setExamId} /> : null}
      {step === 'date' ? (
        <DateBody
          value={examDate}
          unknown={dateUnknown}
          today={today}
          nowMs={nowMs}
          error={dateError}
          onChange={(day) => {
            setExamDate(day);
            if (day) setDateUnknown(false);
          }}
          onToggleUnknown={() => {
            const on = !dateUnknown;
            setDateUnknown(on);
            if (on) setExamDate('');
          }}
        />
      ) : null}
      {step === 'start' ? (
        <StartBody
          value={startMode}
          note={startNote}
          onChange={(mode) => {
            setStartMode(mode);
            setPlacementPicked(mode === 'placement');
          }}
        />
      ) : null}
      {step === 'goal' ? <GoalBody value={goal} onChange={setGoal} /> : null}
    </Screen>
  );
}
