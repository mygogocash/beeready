import { REVIEW_INTERVALS_DAYS, REVIEW_LEARNED_AFTER, bangkokDay, nextReview } from '@beeready/shared';
import { router } from 'expo-router';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { Bee } from '@/components/mascot';
import { Button, Card, Screen } from '@/components/ui';
import type { LocalResult } from '@/lib/store';
import { useStore } from '@/lib/store';

import type { LessonSet } from './lesson-set';
import { Txt } from './txt';

/**
 * What a finished review did, by the same rules the server applies (nextReview): questions learned
 * (third correct review in a row), questions moved to a later day, and mistakes (due again today).
 */
export function reviewOutcome(set: Pick<LessonSet, 'due'>, result: LocalResult) {
  const answers = result.score?.answers ?? [];
  const day = bangkokDay(result.finishedAt);
  let learned = 0;
  let later = 0;
  for (const a of answers) {
    const prev = set.due?.get(a.questionId) ?? null;
    if (!a.correct || !prev) continue;
    const next = nextReview(prev, true, day, true);
    if (next && next !== prev) {
      if (next.learned) learned += 1;
      else later += 1;
    }
  }
  const wrong = answers.filter((a) => !a.correct).map((a) => a.questionId);
  return { learned, later, wrong };
}

/** Sparkles around the mascot (decorative). */
const SPARKLES: { top: number; left: number; size: number; color: string }[] = [
  { top: 4, left: 6, size: 22, color: '#F5B400' },
  { top: 0, left: 150, size: 18, color: '#12805C' },
  { top: 70, left: -6, size: 16, color: '#33447A' },
  { top: 92, left: 160, size: 24, color: '#F5B400' },
  { top: 132, left: 20, size: 14, color: '#DB9D00' },
];

/** End of a mistake review: a celebration, how many questions were learned, and what comes next. */
export function ReviewSummary({
  set,
  result,
  onAgain,
  onMore,
}: {
  set: LessonSet;
  result: LocalResult;
  /** Review this session's mistakes again (they are due again today). */
  onAgain: () => void;
  /** Start the next round of the due queue. */
  onMore?: () => void;
}) {
  const dueIds = useStore((s) => s.summary.review.dueIds);
  // A review result is scored on the device from the checks, so it always has a score.
  const score = result.score!;
  const { learned, later, wrong } = reviewOutcome(set, result);
  const perfect = wrong.length === 0;
  // The mistakes of this round are due again today; anything else due is the rest of the queue.
  const moreDue = dueIds.filter((id) => !wrong.includes(id)).length;
  // Right answers move a question on only on or after its due day (and never a learned one).
  const moved = learned + later;

  return (
    <Screen
      testID="review-summary"
      footer={<Button testID="review-done" size="lg" label="เสร็จสิ้น" onPress={() => router.dismissTo('/')} />}
    >
      <View className="items-center gap-2 pt-6 md:pt-10">
        <View className="rounded-full bg-navy-50 px-3 py-0.5">
          <Txt className="text-xs font-bold text-navy-700">ทบทวนข้อที่ผิด</Txt>
        </View>
        <View className="h-44 w-44 items-center justify-center" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {SPARKLES.map((s, i) => (
            <View key={i} className="absolute" style={{ top: s.top, left: s.left }}>
              <Icon name="sparkle" size={s.size} color={s.color} filled />
            </View>
          ))}
          <Bee mood="cheer" size={132} />
        </View>
        <Txt accessibilityRole="header" className="text-center text-2xl font-bold text-navy-900">
          {perfect ? 'ทบทวนครบ ถูกทุกข้อ!' : 'ทบทวนเสร็จแล้ว เก่งมาก!'}
        </Txt>
        <Txt className="text-center text-base text-ink-700">
          {learned > 0
            ? `จำได้แล้ว ${learned} ข้อ ข้อเหล่านี้ไม่ต้องทบทวนอีก`
            : !perfect
              ? 'ข้อที่ยังผิดจะรอให้ทบทวนอีกครั้งวันนี้'
              : moved === score.total
                ? 'ทุกข้อเลื่อนไปทบทวนรอบถัดไปแล้ว'
                : moved > 0
                  ? `เลื่อนไปทบทวนรอบถัดไป ${moved} ข้อ ข้อที่เหลือยังไม่ถึงรอบ จึงยังอยู่รอบเดิม`
                  : 'ข้อเหล่านี้ยังไม่ถึงรอบทบทวน จึงยังอยู่รอบเดิม'}
        </Txt>
      </View>

      <View testID="review-learned" className="mt-5 flex-row items-center gap-4 rounded-3xl border-2 border-honey-300 bg-honey-50 px-5 py-4">
        <View className="h-14 w-14 items-center justify-center rounded-2xl bg-honey-400">
          <Icon name="star" size={30} color="#FFFFFF" filled />
        </View>
        <View className="flex-1">
          <Txt className="text-sm text-honey-700">จำได้แล้วในรอบนี้</Txt>
          <Txt className="text-3xl font-bold text-navy-900">{`${learned} ข้อ`}</Txt>
        </View>
      </View>

      <View className="mt-3 flex-row gap-2 md:gap-3">
        <Stat testID="review-correct" icon="check" value={`${score.correct}/${score.total}`} caption="ตอบถูก" />
        <Stat testID="review-later" icon="calendar" value={`${later}`} caption="เลื่อนไปทบทวนวันหลัง" />
        <Stat testID="review-xp" icon="bolt" value={`+${result.xp}`} caption="XP" />
      </View>

      <Card className="mt-3 gap-2" testID="review-plan">
        <Txt className="text-base font-bold text-navy-900">รอบทบทวน</Txt>
        {REVIEW_INTERVALS_DAYS.map((days, i) => (
          <View key={days} className="flex-row items-center gap-3">
            <View className={`h-7 w-7 items-center justify-center rounded-full ${i + 1 === REVIEW_LEARNED_AFTER ? 'bg-ok-500' : 'bg-navy-50'}`}>
              <Txt className={`text-xs font-bold ${i + 1 === REVIEW_LEARNED_AFTER ? 'text-white' : 'text-navy-700'}`}>{i + 1}</Txt>
            </View>
            <Txt className="flex-1 text-sm text-ink-700">
              {i + 1 === REVIEW_LEARNED_AFTER
                ? `ถูกครบ ${REVIEW_LEARNED_AFTER} ครั้งติดกัน จำได้แล้ว`
                : `ถูกครั้งที่ ${i + 1} ทบทวนอีกครั้งใน ${days} วัน`}
            </Txt>
          </View>
        ))}
        <Txt className="text-xs text-ink-500">ตอบผิดเมื่อไร ข้อนั้นเริ่มนับใหม่ และกลับมาให้ทบทวนวันนี้</Txt>
      </Card>

      <View className="mt-4 gap-2">
        {wrong.length > 0 ? (
          <Button
            testID="review-again"
            variant="honey"
            icon={<Icon name="refresh" size={18} color="#0C1633" />}
            label={`ทบทวนข้อที่ยังผิดอีกครั้ง (${wrong.length})`}
            onPress={onAgain}
          />
        ) : null}
        {onMore && moreDue > 0 ? (
          <Button
            testID="review-more"
            variant="ghost"
            icon={<Icon name="play" size={18} color="#14224A" />}
            label={`ทบทวนข้อที่ถึงรอบต่อ (${moreDue})`}
            onPress={onMore}
          />
        ) : null}
      </View>
    </Screen>
  );
}

function Stat({
  icon,
  value,
  caption,
  testID,
}: {
  icon: 'check' | 'calendar' | 'bolt';
  value: string;
  caption: string;
  testID: string;
}) {
  return (
    <View testID={testID} className="flex-1 items-center gap-1 rounded-3xl border border-ink-100 bg-white px-2 py-3">
      <Icon name={icon} size={20} color="#DB9D00" />
      <Txt className="text-center text-xl font-bold text-navy-900">{value}</Txt>
      <Txt className="text-center text-xs text-ink-500">{caption}</Txt>
    </View>
  );
}
