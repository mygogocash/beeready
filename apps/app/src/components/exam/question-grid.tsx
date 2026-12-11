import type { Question, SubjectInfo } from '@beeready/shared';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Icon } from '@/components/icons';
import { T } from '@/components/ui';

/** Counts shown in the grid legend and the submit dialog. */
export function examCounts(answers: readonly (number | null)[], flags: readonly boolean[]) {
  const answered = answers.filter((a) => a !== null).length;
  return { answered, unanswered: answers.length - answered, flagged: flags.filter(Boolean).length };
}

/** Consecutive runs of questions from the same subject (the mock is ordered by subject). */
function groupsOf(questions: readonly Question[]) {
  const groups: { subjectId: string; start: number; end: number }[] = [];
  questions.forEach((q, i) => {
    const last = groups[groups.length - 1];
    if (last && last.subjectId === q.subjectId) last.end = i;
    else groups.push({ subjectId: q.subjectId, start: i, end: i });
  });
  return groups;
}

/**
 * The question-number grid, as on the OCSC e-Exam: one numbered cell per question.
 * Answered = navy, unanswered = white, flagged = honey corner, current = outlined.
 */
export function QuestionGrid({
  questions,
  subjects,
  answers,
  flags,
  current,
  onJump,
}: {
  questions: readonly Question[];
  subjects: readonly SubjectInfo[];
  answers: readonly (number | null)[];
  flags: readonly boolean[];
  current: number;
  onJump: (index: number) => void;
}) {
  const counts = examCounts(answers, flags);
  return (
    <View className="gap-4" testID="exam-grid">
      <Legend {...counts} />
      {groupsOf(questions).map((g) => {
        const subject = subjects.find((s) => s.id === g.subjectId);
        return (
          <View key={`${g.subjectId}-${g.start}`} className="gap-2">
            <T className="text-sm font-bold text-ink-700">
              {subject?.shortTitle ?? g.subjectId}
              <T className="text-sm text-ink-500">{`  ข้อ ${g.start + 1}–${g.end + 1}`}</T>
            </T>
            <View className="flex-row flex-wrap gap-1">
              {questions.slice(g.start, g.end + 1).map((q, k) => {
                const i = g.start + k;
                return (
                  <GridCell
                    key={q.id}
                    n={i + 1}
                    answered={answers[i] !== null && answers[i] !== undefined}
                    flagged={!!flags[i]}
                    current={i === current}
                    onPress={() => onJump(i)}
                  />
                );
              })}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function GridCell({
  n,
  answered,
  flagged,
  current,
  onPress,
}: {
  n: number;
  answered: boolean;
  flagged: boolean;
  current: boolean;
  onPress: () => void;
}) {
  const label = `ข้อ ${n} ${answered ? 'ตอบแล้ว' : 'ยังไม่ตอบ'}${flagged ? ' ทำเครื่องหมายไว้' : ''}${current ? ' (ข้อปัจจุบัน)' : ''}`;
  return (
    <Pressable
      testID={`grid-cell-${n}`}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: current }}
      onPress={onPress}
      className={`rounded-2xl border-2 p-0.5 ${current ? 'border-navy-800' : 'border-transparent'}`}
    >
      <View
        className={`h-11 w-11 items-center justify-center overflow-hidden rounded-xl ${
          answered ? 'bg-navy-800' : 'border-2 border-ink-100 bg-white'
        }`}
      >
        <T className={`font-bold ${answered ? 'text-white' : 'text-navy-800'}`}>{n}</T>
        {flagged ? <CornerMark /> : null}
      </View>
    </Pressable>
  );
}

/** Honey triangle in the top-right corner of a flagged cell. */
function CornerMark({ size = 14 }: { size?: number }) {
  return (
    <View
      className="absolute right-0 top-0 h-0 w-0 border-l-transparent border-t-honey-400"
      style={{ borderTopWidth: size, borderLeftWidth: size }}
    />
  );
}

function Legend({ answered, unanswered, flagged }: { answered: number; unanswered: number; flagged: number }) {
  return (
    <View className="flex-row flex-wrap gap-x-4 gap-y-2" testID="exam-grid-legend">
      <LegendItem swatch={<View className="h-5 w-5 rounded-md bg-navy-800" />} label="ตอบแล้ว" count={answered} testID="count-answered" />
      <LegendItem
        swatch={<View className="h-5 w-5 rounded-md border-2 border-ink-100 bg-white" />}
        label="ยังไม่ตอบ"
        count={unanswered}
        testID="count-unanswered"
      />
      <LegendItem
        swatch={
          <View className="h-5 w-5 overflow-hidden rounded-md border-2 border-ink-100 bg-white">
            <CornerMark size={9} />
          </View>
        }
        label="ทำเครื่องหมาย"
        count={flagged}
        testID="count-flagged"
      />
      <LegendItem swatch={<View className="h-5 w-5 rounded-md border-2 border-navy-800" />} label="ข้อปัจจุบัน" />
    </View>
  );
}

function LegendItem({ swatch, label, count, testID }: { swatch: ReactNode; label: string; count?: number; testID?: string }) {
  return (
    <View className="flex-row items-center gap-1.5">
      {swatch}
      <T className="text-sm text-ink-700">{label}</T>
      {count !== undefined ? (
        <T testID={testID} className="text-sm font-bold text-navy-900">
          {count}
        </T>
      ) : null}
    </View>
  );
}

/** Flag icon colour helper shared by the footer toggle. */
export function FlagGlyph({ active, size = 20 }: { active: boolean; size?: number }) {
  return <Icon name="flag" size={size} color={active ? '#B37F00' : '#687089'} filled={active} />;
}
