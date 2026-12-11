import { type Profile, type ProgressSummary, daysUntilExam } from '@beeready/shared';
import { Link } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Icon } from '@/components/icons';
import { Bee } from '@/components/mascot';
import { T } from '@/components/ui';

import { Bar } from './bar';
import { Ring } from './ring';

const TILE = 'min-h-16 flex-1 justify-center gap-0.5 rounded-2xl border border-ink-100 bg-white px-2.5 py-2 md:px-3';

/** Compact stat: a small icon and label on top, the value below (fits three across at 360 px). */
function Tile({
  testID,
  icon,
  value,
  label,
  href,
  a11y,
}: {
  testID: string;
  icon: ReactNode;
  value: string;
  label: string;
  href?: string;
  a11y: string;
}) {
  const body = (
    <>
      <View className="flex-row items-center gap-1">
        {icon}
        <T className="shrink text-xs text-ink-500" numberOfLines={1}>
          {label}
        </T>
      </View>
      <T className="text-base font-bold text-navy-900 md:text-lg" numberOfLines={1}>
        {value}
      </T>
    </>
  );
  if (href) {
    return (
      <Link href={href} asChild>
        <Pressable testID={testID} accessibilityRole="link" accessibilityLabel={a11y} className={`${TILE} active:bg-navy-50`}>
          {body}
        </Pressable>
      </Link>
    );
  }
  return (
    <View testID={testID} accessible accessibilityLabel={a11y} className={TILE}>
      {body}
    </View>
  );
}

/** Home header: days to the exam, streak, readiness. */
export function StatsRow({ profile, summary }: { profile: Profile | null; summary: ProgressSummary }) {
  const days = daysUntilExam(profile?.examDate, Date.now());
  const streak = summary.streak;
  const readiness = summary.readiness?.pct ?? 0;

  let daysTile: ReactNode;
  if (days === null || days < 0) {
    daysTile = (
      <Tile
        testID="stat-days"
        href="/welcome?edit=1"
        icon={<Icon name="calendar" size={16} color="#B37F00" />}
        value={days === null ? 'ตั้งวันสอบ' : 'สอบแล้ว'}
        label={days === null ? 'ยังไม่กำหนด' : 'ตั้งวันสอบใหม่'}
        a11y={days === null ? 'ยังไม่ได้ตั้งวันสอบ แตะเพื่อตั้งวันสอบ' : 'วันสอบผ่านไปแล้ว แตะเพื่อตั้งวันสอบใหม่'}
      />
    );
  } else {
    daysTile = (
      <Tile
        testID="stat-days"
        icon={<Icon name="calendar" size={16} color="#33447A" />}
        value={days === 0 ? 'วันนี้สอบ!' : `อีก ${days} วัน`}
        label={days === 0 ? 'สู้ ๆ นะ' : 'ถึงวันสอบ'}
        a11y={days === 0 ? 'วันนี้สอบ' : `อีก ${days} วันถึงวันสอบ`}
      />
    );
  }

  return (
    <View className="gap-2">
      <View className="flex-row gap-2">
        {daysTile}
        <Tile
          testID="stat-streak"
          icon={<Icon name="flame" size={16} color={streak.current > 0 ? '#F5B400' : '#A6ACBF'} />}
          value={`${streak.current} วัน`}
          label="ต่อเนื่อง"
          a11y={`ฝึกต่อเนื่อง ${streak.current} วัน`}
        />
        <Tile
          testID="stat-readiness"
          icon={<Ring value={readiness / 100} size={16} stroke={3} />}
          value={`${readiness}%`}
          label="ความพร้อม"
          a11y={`ความพร้อม ${readiness} เปอร์เซ็นต์`}
        />
      </View>
      {streak.atRisk && streak.current > 0 ? (
        <View testID="streak-nudge" className="flex-row items-center gap-2 rounded-2xl bg-honey-100 px-3 py-2">
          <Icon name="flame" size={18} color="#DB9D00" />
          <T className="flex-1 text-sm text-honey-700">
            ฝึกวันนี้เพื่อรักษาสถิติ <T className="text-sm font-bold text-honey-700">{streak.current} วัน</T>
          </T>
        </View>
      ) : null}
    </View>
  );
}

/** Today's questions against the daily goal. */
export function DailyGoalCard({ done, goal, className = '' }: { done: number; goal: number; className?: string }) {
  const complete = done >= goal;
  const left = Math.max(0, goal - done);
  return (
    <View testID="daily-goal" className={`flex-row items-center gap-3 rounded-3xl border border-ink-100 bg-white px-4 py-3 ${className}`}>
      <Bee mood={complete ? 'cheer' : 'happy'} size={52} />
      <View className="flex-1 gap-1">
        <View className="flex-row items-baseline justify-between gap-2">
          <T className="font-bold text-navy-900">เป้าหมายวันนี้</T>
          <T className="text-sm text-ink-700">
            <T className="text-sm font-bold text-navy-900">{done}</T>/{goal} ข้อ
          </T>
        </View>
        <Bar value={goal > 0 ? done / goal : 0} barClassName={complete ? 'bg-ok-500' : 'bg-honey-400'} />
        <T className="text-xs text-ink-500">
          {complete ? 'ครบเป้าแล้ว เก่งมาก!' : done === 0 ? `เริ่มสักบท วันนี้ตั้งใจไว้ ${goal} ข้อ` : `อีก ${left} ข้อจะครบเป้า`}
        </T>
      </View>
    </View>
  );
}
