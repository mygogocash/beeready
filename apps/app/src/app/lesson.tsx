import { type Question, unitState } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { LessonPlayer } from '@/components/lesson/lesson-player';
import { resolveLessonSet } from '@/components/lesson/lesson-set';
import { Bee } from '@/components/mascot';
import { Button, ErrorState, IconButton, Loading, Screen } from '@/components/ui';
import { findUnitInfo, getExam, useAsync } from '@/lib/content';
import { useStore } from '@/lib/store';

/**
 * /lesson: practice mode.
 * - ?unit=<unitId>: a unit lesson (kind "lesson"), the unit's questions in order;
 * - ?topics=a,b: weak-topic drill (kind "drill"), up to 10 shuffled questions from those topics;
 * - ?mode=quick: quick practice (kind "drill"), 10 random questions across subjects.
 */
export default function LessonScreen() {
  const params = useLocalSearchParams<{ unit?: string; topics?: string; mode?: string }>();
  const hydrated = useStore((s) => s.hydrated);
  const examId = useStore((s) => s.profile?.examId);
  const exam = getExam(examId ?? undefined);
  const units = useStore((s) => s.summary.units);
  const unlocked = useStore((s) => s.profile?.unlocked);
  const hasProfile = useStore((s) => !!s.profile);

  // Practice needs onboarding. A reload is redirected before paint (+html.tsx); this covers getting
  // here inside the app without a profile, e.g. "ฝึกจุดอ่อน" after a mock started from the landing page.
  useEffect(() => {
    if (hydrated && !hasProfile) router.replace('/welcome');
  }, [hydrated, hasProfile]);

  // The static HTML has no query string: resolve it only after hydration (same first paint).
  const { unit, topics, mode } = params;
  const set = useMemo(
    () => (hydrated ? resolveLessonSet(exam, { unit, topics, mode }) : null),
    [hydrated, exam, unit, topics, mode],
  );
  const pool = useAsync(set ? set.key : null, () => set!.load());
  const poolData = pool.status === 'ready' ? pool.data : null;
  const firstPick = useMemo(() => (set && poolData ? set.pick(poolData) : null), [set, poolData]);

  // "Again" picks a fresh set from the same pool (drills reshuffle) and restarts the player.
  const [replay, setReplay] = useState<{ key: string; n: number; questions: Question[] } | null>(null);
  const current = replay && set && replay.key === set.key ? replay : null;
  const questions = current?.questions ?? firstPick;

  if (!hydrated || !hasProfile) return <Frame><Loading /></Frame>;
  if (!set) return <Problem message="ไม่พบบทเรียนนี้ ลองเลือกบทเรียนจากหน้าหลักอีกครั้ง" />;
  if (set.kind === 'lesson') {
    // The server only records lessons for open units (done, skipped by placement, or current).
    const info = findUnitInfo(exam, set.setId);
    const state = info && unitState(info.subject.units, units, unlocked?.[info.subject.id] ?? 0, set.setId);
    if (state === 'locked') return <Problem message="บทนี้ยังล็อกอยู่ ทำบทก่อนหน้าให้ผ่านก่อนนะ" />;
  }
  if (pool.status === 'error') return <Problem message={pool.message} onRetry={pool.retry} />;
  if (!questions || !poolData) return <Frame><Loading label="กำลังเตรียมบทเรียน…" /></Frame>;
  if (questions.length === 0) return <Problem message="ยังไม่มีข้อฝึกในหัวข้อนี้" />;

  const again = () => setReplay({ key: set.key, n: (current?.n ?? 0) + 1, questions: set.pick(poolData) });
  return <LessonPlayer key={current?.n ?? 0} set={set} exam={exam} questions={questions} onAgain={again} />;
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <Screen
      header={
        <View className="flex-row items-center pt-2">
          <IconButton testID="lesson-close" accessibilityLabel="กลับหน้าหลัก" onPress={() => router.dismissTo('/home')} className="-ml-2">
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
      <View className="items-center pt-8" testID="lesson-error">
        <Bee mood="think" size={112} />
        <ErrorState message={message} onRetry={onRetry} />
        <Button testID="lesson-home" variant={onRetry ? 'plain' : 'primary'} label="กลับหน้าหลัก" onPress={() => router.dismissTo('/home')} />
      </View>
    </Frame>
  );
}
