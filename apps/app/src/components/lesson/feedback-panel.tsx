import { type AnswerReveal, COMBO_THRESHOLD, type Question } from '@beeready/shared';
import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, Pressable, ScrollView, View } from 'react-native';

import { Icon } from '@/components/icons';
import { mathText } from '@/components/math-text';
import { CHOICE_LETTERS } from '@/components/question';
import { TutorButtons } from '@/components/tutor';
import { Button } from '@/components/ui';

import { RichTxt, Txt } from './txt';

const PRAISE = ['เก่งมาก ไปต่อกันเลย', 'แม่นยำมาก', 'ใช่เลย จำไว้ได้ดี', 'ยอดเยี่ยม', 'คิดได้ถูกทาง'];

/**
 * The feedback panel after Check. It sits in the screen footer (fixed at the bottom, not a modal)
 * and slides up a little when it appears. Green-tinted when correct, red-tinted when wrong.
 */
export function FeedbackPanel({
  question,
  reveal,
  choice,
  correct,
  index,
  combo,
  isLast,
  onContinue,
  onReport,
  onTutorOpenChange,
}: {
  question: Question;
  /** The right choice and the explanation, from the server's check. */
  reveal: AnswerReveal;
  /** The answer that was checked. */
  choice: number;
  correct: boolean;
  /** Question position, used to vary the praise. */
  index: number;
  combo: number;
  isLast: boolean;
  onContinue: () => void;
  onReport: () => void;
  /** The AI tutor's sheet opened or closed. */
  onTutorOpenChange?: (open: boolean) => void;
}) {
  const [showWhy, setShowWhy] = useState(!correct);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(anim, { toValue: 1, duration: 180, useNativeDriver: Platform.OS !== 'web' }).start();
    // Keyboard users lose focus when the Check button goes away: put it on "ไปต่อ".
    // (Programmatic focus after a pointer tap does not show the focus ring.)
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.querySelector<HTMLElement>('[data-testid="continue-button"]')?.focus({ preventScroll: true });
    }
  }, [anim]);

  const praise = combo >= COMBO_THRESHOLD ? `ถูกติดต่อกัน ${combo} ข้อแล้ว` : PRAISE[index % PRAISE.length];
  const answer = `${CHOICE_LETTERS[reveal.answerIndex]}. ${question.choices[reveal.answerIndex]}`;
  const tone = correct
    ? { panel: 'border-ok-100 bg-ok-50', badge: 'bg-ok-500', title: 'text-ok-700' }
    : { panel: 'border-bad-100 bg-bad-50', badge: 'bg-bad-500', title: 'text-bad-700' };

  return (
    <Animated.View
      style={{
        opacity: anim,
        transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }],
      }}
    >
      <View
        testID="feedback-sheet"
        accessibilityLiveRegion="polite"
        className={`-mx-4 -my-3 gap-3 border-t-2 px-4 pb-4 pt-4 md:mx-0 md:my-0 md:rounded-3xl md:border-2 md:px-5 ${tone.panel}`}
      >
        <View className="flex-row items-center gap-3" testID={correct ? 'feedback-correct' : 'feedback-wrong'}>
          <View className={`h-11 w-11 items-center justify-center rounded-full ${tone.badge}`}>
            <Icon name={correct ? 'check' : 'close'} size={24} color="#FFFFFF" />
          </View>
          <View className="flex-1">
            <Txt className={`text-xl font-bold ${tone.title}`}>{correct ? 'ถูกต้อง!' : 'ยังไม่ถูก'}</Txt>
            {correct ? <Txt className="text-sm text-ok-700">{praise}</Txt> : null}
          </View>
          <Pressable
            testID="feedback-flag"
            accessibilityRole="button"
            accessibilityLabel="แจ้งปัญหาข้อนี้"
            onPress={onReport}
            hitSlop={6}
            className="min-h-11 flex-row items-center gap-1 rounded-full px-2 active:bg-white/60"
          >
            <Icon name="flag" size={16} color="#687089" />
            <Txt className="text-xs text-ink-500">แจ้งปัญหา</Txt>
          </Pressable>
        </View>

        {correct ? null : (
          <Txt className="text-base text-ink-900">
            คำตอบที่ถูก: <Txt className="font-bold text-ok-700" {...mathText(answer, 'text-base font-bold text-ok-700')} />
          </Txt>
        )}

        {showWhy ? (
          <ScrollView className="max-h-40 md:max-h-56" testID="feedback-explanation">
            <RichTxt text={reveal.explanation} className="text-sm text-ink-700" />
          </ScrollView>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowWhy(true)}
            testID="feedback-why"
            className="min-h-11 flex-row items-center gap-1 self-start rounded-full active:opacity-70"
          >
            <Icon name="info" size={18} color="#0B5E43" />
            <Txt className="text-sm font-bold text-ok-700">ดูคำอธิบาย</Txt>
          </Pressable>
        )}

        <TutorButtons questionId={question.id} choice={choice} onOpenChange={onTutorOpenChange} />

        <Button
          testID="continue-button"
          size="lg"
          label={isLast ? 'ดูสรุปผล' : 'ไปต่อ'}
          onPress={onContinue}
        />
      </View>
    </Animated.View>
  );
}
