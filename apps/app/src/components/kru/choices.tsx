import type { KruReviewItem, Question } from '@beeready/shared';
import { Pressable, View } from 'react-native';

import { CHOICE_LETTERS, QuestionBody } from '@/components/question';
import { RichText, T } from '@/components/ui';

/**
 * Text-only choices (test design 5): the picked one gets a tag. After scoring, the right choice and
 * the learner's wrong one are marked, and the เฉลย sits under them.
 */
export function ChoiceList({
  question,
  choice,
  onChoose,
  review,
  showExplanation = true,
}: {
  question: Question;
  choice: number | null | undefined;
  onChoose?: (i: number) => void;
  review?: KruReviewItem;
  showExplanation?: boolean;
}) {
  return (
    <View className="gap-2">
      {question.choices.map((c, i) => {
        const picked = choice === i;
        const right = review && review.answerIndex === i;
        const wrongPick = review && picked && !review.correct;
        return (
          <Pressable
            key={i}
            accessibilityRole="radio"
            accessibilityState={{ selected: picked, disabled: !onChoose }}
            disabled={!onChoose}
            onPress={() => onChoose?.(i)}
            testID={`choice-${question.id}-${i}`}
            className="flex-row items-center gap-3 rounded-xl px-2 py-2 active:bg-navy-50"
          >
            <T className={`${picked ? 'font-bold' : ''} ${wrongPick ? 'text-bad-500 line-through' : ''}`}>
              {CHOICE_LETTERS[i]}. {c}
            </T>
            {picked && !review ? <T className="rounded bg-ok-500 px-2 text-xs text-white">เลือกแล้ว</T> : null}
            {right ? <T className="rounded bg-ok-500 px-2 text-xs text-white">คำตอบที่ถูก</T> : null}
            {wrongPick ? <T className="rounded bg-bad-500 px-2 text-xs text-white">ผิด</T> : null}
          </Pressable>
        );
      })}
      {review && showExplanation ? (
        <View className="flex-row gap-2 border-t border-ink-300 pt-2">
          <T className="self-start rounded bg-honey-200 px-2 text-sm font-bold">เฉลย</T>
          <RichText className="flex-1 text-sm" text={`${CHOICE_LETTERS[review.answerIndex]}. ${question.choices[review.answerIndex]} — ${review.explanation}`} />
        </View>
      ) : null}
    </View>
  );
}

/** A question with its number and choices (lesson quiz, results review). */
export function NumberedQuestion(props: Parameters<typeof ChoiceList>[0] & { n: number }) {
  return (
    <View className="gap-3 rounded-3xl border border-ink-900 p-5" testID={`q-${props.question.id}`}>
      <View className="flex-row gap-3">
        <T className="text-2xl font-bold">{String(props.n).padStart(2, '0')}</T>
        <View className="flex-1">
          <QuestionBody question={props.question} testID={`qb-${props.question.id}`} />
        </View>
      </View>
      <ChoiceList {...props} />
    </View>
  );
}
