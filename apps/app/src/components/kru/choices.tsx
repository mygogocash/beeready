import { type KruReviewItem, type Question, splitHighlights } from '@beeready/shared';
import type { ReactNode } from 'react';
import { Text as RNText, Pressable, View } from 'react-native';

import { Card, Highlight, Pop, Shake, StatusTag, Text, type TextVariant, color } from '@/components/bee';
import { spaceActivates } from '@/components/bee/keys';
import { CHOICE_LETTERS } from '@/components/question';

/** Text with **key term** markup: the term is bold on a honey highlight (same size as the text). */
export function KruRichText({ text, variant = 'body', className = '', testID }: { text: string; variant?: TextVariant; className?: string; testID?: string }) {
  return (
    <Text variant={variant} className={className} testID={testID}>
      {splitHighlights(text).map((run, i) =>
        run.highlight ? (
          <RNText key={i} className="rounded bg-hive-500 px-1 font-bold">
            {run.text}
          </RNText>
        ) : (
          run.text
        ),
      )}
    </Text>
  );
}

/** The question: passage, table, then the prompt (bold key words). */
export function KruQuestionBody({ question, testID = 'question', variant = 'lead' }: { question: Question; testID?: string; variant?: TextVariant }) {
  return (
    <View className="gap-4" testID={testID}>
      {question.passage ? (
        <View className="rounded-[18px] border border-cocoa-200 bg-white p-4">
          <Text variant="body">{question.passage}</Text>
        </View>
      ) : null}
      {question.table ? (
        <View className="overflow-hidden rounded-[18px] border border-cocoa-900 bg-white">
          {question.table.caption ? (
            <Text variant="small" weight="bold" className="bg-hive-200 px-3 py-2">
              {question.table.caption}
            </Text>
          ) : null}
          <View className="flex-row border-b border-cocoa-900 bg-hive-200">
            {question.table.header.map((h, i) => (
              <Text key={i} variant="small" weight="bold" className="flex-1 px-2 py-2 text-center">
                {h}
              </Text>
            ))}
          </View>
          {question.table.rows.map((row, r) => (
            <View key={r} className="flex-row border-t border-cocoa-200">
              {row.map((cell, c) => (
                <Text key={c} variant="small" className="flex-1 px-2 py-2 text-center">
                  {cell}
                </Text>
              ))}
            </View>
          ))}
        </View>
      ) : null}
      <KruRichText text={question.prompt} variant={variant} testID={`${testID}-prompt`} />
    </View>
  );
}

/**
 * Text-only choices (test design 5): Thai letter, then the words; the picked one gets a sky tag.
 * After scoring, the right choice is green and the learner's wrong one red and struck through, and
 * the เฉลย sits under them.
 */
export function ChoiceList({
  question,
  choice,
  onChoose,
  review,
  showExplanation = true,
  inline = false,
}: {
  question: Question;
  choice: number | null | undefined;
  onChoose?: (i: number) => void;
  review?: KruReviewItem;
  showExplanation?: boolean;
  /** Choices side by side in a smaller size (the lesson's ลองทำ list in the design). */
  inline?: boolean;
}) {
  return (
    <View className="gap-1">
      <View className={inline ? 'flex-row flex-wrap gap-x-3 gap-y-1' : 'gap-1'} accessibilityRole="radiogroup" accessibilityLabel={question.prompt}>
      {question.choices.map((c, i) => {
        const picked = choice === i;
        const right = review && review.answerIndex === i;
        const wrongPick = review && picked && !review.correct;
        const bg = !review && picked ? color.sky : right ? '#D7F0E0' : wrongPick ? '#FBE0E1' : 'transparent';
        return (
          <Pressable
            key={i}
            accessibilityRole="radio"
            accessibilityState={{ checked: picked, disabled: !onChoose }}
            aria-checked={picked}
            disabled={!onChoose}
            onPress={() => onChoose?.(i)}
            {...spaceActivates(() => onChoose?.(i), !onChoose)}
            testID={`choice-${question.id}-${i}`}
            className={`min-h-[44px] flex-row items-center rounded-[12px] px-2 active:bg-hive-200 ${inline ? 'max-w-full gap-1' : 'gap-4'}`}
          >
            <Text variant={inline ? 'small' : 'body'} weight="bold" className={inline ? '' : 'w-6'}>
              {inline ? `${CHOICE_LETTERS[i]}.` : CHOICE_LETTERS[i]}
            </Text>
            <ChoiceMotion pop={!review && picked} shake={!!wrongPick}>
              <View style={{ backgroundColor: bg }} className="flex-shrink rounded-[8px] px-2 py-0.5">
                <Text variant={inline ? 'small' : 'lead'} weight={picked || right ? 'medium' : 'regular'} className={wrongPick ? 'line-through' : ''}>
                  {c}
                </Text>
              </View>
            </ChoiceMotion>
            {right ? <StatusTag status="ok" label="คำตอบที่ถูก" /> : null}
            {wrongPick ? <StatusTag status="error" label="ผิด" /> : null}
          </Pressable>
        );
      })}
      </View>
      {review && showExplanation ? <Explanation question={question} review={review} /> : null}
    </View>
  );
}

/** Picking bounces the sky tag a little; the learner's wrong pick shakes once in the เฉลย. */
function ChoiceMotion({ pop, shake, children }: { pop: boolean; shake: boolean; children: ReactNode }) {
  if (shake) return <Shake style={{ flexShrink: 1 }}>{children}</Shake>;
  return (
    <Pop trigger={pop} style={{ flexShrink: 1 }}>
      {children}
    </Pop>
  );
}

function Explanation({ question, review }: { question: Question; review: KruReviewItem }) {
  return (
    <View className="mt-3 flex-row gap-3 border-t border-cocoa-900 pt-3">
      <Highlight size="small">เฉลย</Highlight>
      <KruRichText className="flex-1" variant="small" text={`${CHOICE_LETTERS[review.answerIndex]}. ${question.choices[review.answerIndex]} — ${review.explanation}`} />
    </View>
  );
}

/** A question card with its number and choices (lesson ลองทำ quiz, results review). */
export function NumberedQuestion(props: Parameters<typeof ChoiceList>[0] & { n: number }) {
  const r = props.review;
  return (
    <Card tone={r ? 'cream' : 'white'} size="card" className="gap-4" testID={`q-${props.question.id}`}>
      <View className="flex-row gap-4">
        <Text variant="h3" className="w-12">
          {String(props.n).padStart(2, '0')}
        </Text>
        <View className="flex-1">
          <KruQuestionBody question={props.question} testID={`qb-${props.question.id}`} />
        </View>
        {r ? <StatusTag status={r.correct ? 'ok' : 'error'} label={r.correct ? 'ถูก' : 'ผิด'} /> : null}
      </View>
      <View className="md:pl-16">
        <ChoiceList {...props} />
      </View>
    </Card>
  );
}


/**
 * One question of the lesson's ลองทำ list (design: one card, numbered rows, choices side by side,
 * a line between rows). The card itself is the caller's.
 */
export function QuizRow(props: Parameters<typeof ChoiceList>[0] & { n: number; last?: boolean }) {
  const r = props.review;
  const { n, last, ...list } = props;
  return (
    <View testID={`q-${props.question.id}`} className={`gap-2 py-4 ${last ? '' : 'border-b border-cocoa-200'}`}>
      <View className="flex-row items-start gap-2">
        <Text variant="body" weight="bold">
          {n}.
        </Text>
        <View className="flex-1">
          <KruQuestionBody question={props.question} testID={`qb-${props.question.id}`} variant="body" />
        </View>
        {r ? <StatusTag status={r.correct ? 'ok' : 'error'} label={r.correct ? 'ถูก' : 'ผิด'} /> : null}
      </View>
      <View className="pl-4">
        <ChoiceList {...list} inline />
      </View>
    </View>
  );
}
