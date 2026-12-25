import type { Question } from '@beeready/shared';
import { Pressable, View } from 'react-native';

import { Icon } from './icons';
import { mathText } from './math-text';
import { RichText, T } from './ui';

/** Thai choice letters, as on the real exam sheet. */
export const CHOICE_LETTERS = ['ก', 'ข', 'ค', 'ง', 'จ'];

/**
 * The question itself: optional reading passage, optional data table, then the prompt with the
 * key term highlighted. Shared by lessons, the placement quiz, the mock exam and result review.
 */
export function QuestionBody({ question, testID = 'question' }: { question: Question; testID?: string }) {
  return (
    <View className="gap-4" testID={testID}>
      {question.passage ? (
        <View className="rounded-2xl border border-ink-100 bg-white p-4">
          <T className="text-base text-ink-700" {...mathText(question.passage, 'text-base text-ink-700')} />
        </View>
      ) : null}
      {question.table ? <DataTable table={question.table} /> : null}
      <RichText text={question.prompt} className="text-xl font-bold text-navy-900" testID={`${testID}-prompt`} />
    </View>
  );
}

function DataTable({ table }: { table: NonNullable<Question['table']> }) {
  return (
    <View className="overflow-hidden rounded-2xl border border-ink-100 bg-white">
      {table.caption ? <T className="bg-navy-50 px-3 py-2 text-sm font-bold text-navy-800">{table.caption}</T> : null}
      <View className="flex-row border-b border-ink-100 bg-navy-50">
        {table.header.map((h, i) => (
          <T key={i} className="flex-1 px-2 py-2 text-center text-sm font-bold text-navy-800">
            {h}
          </T>
        ))}
      </View>
      {table.rows.map((row, r) => (
        <View key={r} className={`flex-row ${r % 2 ? 'bg-cream' : 'bg-white'}`}>
          {row.map((cell, c) => (
            <T key={c} className="flex-1 px-2 py-2 text-center text-sm" {...mathText(cell, 'text-sm')} />
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * - idle: selectable; selected: chosen, not checked yet
 * - correct: the chosen answer was right; wrong: the chosen answer was wrong
 * - reveal: the right answer, shown after a wrong choice; dim: other choices after checking
 */
export type AnswerState = 'idle' | 'selected' | 'correct' | 'wrong' | 'reveal' | 'dim';

const BOX: Record<AnswerState, string> = {
  idle: 'border-ink-100 bg-white active:bg-navy-50',
  selected: 'border-navy-700 bg-navy-50',
  correct: 'border-ok-500 bg-ok-50',
  wrong: 'border-bad-500 bg-bad-50',
  reveal: 'border-ok-500 bg-white',
  dim: 'border-ink-100 bg-white opacity-60',
};
const BADGE_BOX: Record<AnswerState, string> = {
  idle: 'bg-navy-50',
  selected: 'bg-navy-800',
  correct: 'bg-ok-500',
  wrong: 'bg-bad-500',
  reveal: 'bg-ok-500',
  dim: 'bg-navy-50',
};
const BADGE_TEXT: Record<AnswerState, string> = {
  idle: 'text-navy-700',
  selected: 'text-white',
  correct: 'text-white',
  wrong: 'text-white',
  reveal: 'text-white',
  dim: 'text-ink-500',
};

/** A large answer card (min 56 px tall): letter badge plus the choice text. */
export function AnswerCard({
  index,
  text,
  state,
  onPress,
  disabled,
  testID,
}: {
  index: number;
  text: string;
  state: AnswerState;
  onPress?: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const icon = state === 'correct' || state === 'reveal' ? 'check' : state === 'wrong' ? 'close' : null;
  return (
    <Pressable
      testID={testID ?? `choice-${index}`}
      accessibilityRole="radio"
      accessibilityState={{ selected: state === 'selected' || state === 'correct' || state === 'wrong', disabled }}
      aria-checked={state === 'selected' || state === 'correct' || state === 'wrong'}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-14 flex-row items-center gap-3 rounded-2xl border-2 px-3 py-3 ${BOX[state]}`}
    >
      <View className={`h-9 w-9 items-center justify-center rounded-xl ${BADGE_BOX[state]}`}>
        <T className={`font-bold ${BADGE_TEXT[state]}`}>{CHOICE_LETTERS[index]}</T>
      </View>
      <T className="flex-1 text-lg text-ink-900" {...mathText(text, 'text-lg text-ink-900')} />
      {icon ? <Icon name={icon} size={22} color={state === 'wrong' ? '#D64545' : '#12805C'} /> : null}
    </Pressable>
  );
}
