import { type AttemptScore, type ExamInfo, type PlacementLevel, placementLevel } from '@beeready/shared';
import { View } from 'react-native';

import { subjectsOf } from '@/lib/content';

import { Bee } from '../mascot';
import { T } from '../ui';
import { Pill } from './pill';

const LEVEL: Record<PlacementLevel, { name: string; text: string }> = {
  beginner: { name: 'พื้นฐาน', text: 'เริ่มจากบทแรก ค่อย ๆ ไปทีละขั้น บีอยู่ด้วยตลอดทาง' },
  intermediate: { name: 'กลาง', text: 'พื้นฐานดีแล้ว ข้ามบทที่รู้แล้ว ไปฝึกเรื่องที่ยังไม่แม่น' },
  advanced: { name: 'สูง', text: 'เก่งมาก! ข้ามไปฝึกบทที่ท้าทายขึ้นได้เลย' },
};

/** The placement quiz result: level, then per subject the score and how many units were skipped. */
export function PlacementResult({
  exam,
  score,
  unlocked,
}: {
  exam: ExamInfo;
  score: AttemptScore;
  unlocked: Record<string, number>;
}) {
  const level = placementLevel(score.pct);
  const copy = LEVEL[level];
  const mood = level === 'beginner' ? 'happy' : 'cheer';
  return (
    <View className="gap-5" testID="placement-result">
      <View className="items-center gap-2 pt-2">
        <View className="md:hidden">
          <Bee mood={mood} size={112} />
        </View>
        <View className="hidden md:flex">
          <Bee mood={mood} size={160} />
        </View>
        <T className="text-sm font-bold text-ink-500">ผลวัดระดับ</T>
        <T className="text-center text-3xl font-bold text-navy-900" testID="placement-level">
          ระดับ{copy.name}
        </T>
        <View className="rounded-full bg-honey-100 px-4 py-1" testID="placement-score">
          <T className="font-bold text-navy-900">
            ตอบถูก {score.correct} จาก {score.total} ข้อ · {score.pct}%
          </T>
        </View>
        <T className="max-w-[440px] text-center text-ink-700">{copy.text}</T>
      </View>

      <View className="rounded-3xl border border-ink-100 bg-white px-2 py-1 md:px-3">
        {subjectsOf(exam).map((s, i) => {
          const sub = score.bySubject.find((b) => b.subjectId === s.id);
          const skip = unlocked[s.id] ?? 0;
          return (
            <View
              key={s.id}
              testID={`placement-subject-${s.id}`}
              className={`flex-row items-center gap-3 px-3 py-3 ${i > 0 ? 'border-t border-ink-100' : ''}`}
            >
              <View className="flex-1 gap-0.5">
                <T className="font-bold text-navy-900">{s.shortTitle}</T>
                <T className="text-sm text-ink-500">
                  ถูก {sub?.correct ?? 0}/{sub?.total ?? 0} ข้อ
                </T>
              </View>
              {skip > 0 ? (
                <Pill label={`ข้ามได้ ${skip} บท`} tone="honey" icon="bolt" className="self-center" />
              ) : (
                <Pill label="เริ่มบทแรก" tone="navy" className="self-center" />
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}
