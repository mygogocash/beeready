import {
  type AnswerReveal,
  type AttemptScore,
  type ExamInfo,
  type ExamResult,
  type Question,
  type ScoredAnswer,
  type SubjectInfo,
  type TopicScore,
  formatClock,
  percent,
  stripHighlights,
  topicTitle,
  weakestTopics,
} from '@beeready/shared';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Icon } from '@/components/icons';
import { Bee } from '@/components/mascot';
import { MascotSay } from '@/components/mascot-say';
import { mathText } from '@/components/math-text';
import { AnswerCard, type AnswerState, CHOICE_LETTERS, QuestionBody } from '@/components/question';
import { TutorButtons } from '@/components/tutor';
import { Button, Card, ProgressBar, RichText, T } from '@/components/ui';
import type { LocalResult } from '@/lib/store';


/** Pass / not yet pass pill. */
export function PassPill({ passed, size = 'sm' }: { passed: boolean; size?: 'sm' | 'lg' }) {
  return (
    <View
      className={`flex-row items-center gap-1 self-start rounded-full ${size === 'lg' ? 'px-4 py-1' : 'px-2.5 py-0.5'} ${
        passed ? 'bg-ok-50' : 'bg-bad-50'
      }`}
    >
      <Icon name={passed ? 'check' : 'close'} size={size === 'lg' ? 18 : 14} color={passed ? '#0B5E43' : '#A12F2F'} />
      <T className={`font-bold ${size === 'lg' ? 'text-base' : 'text-xs'} ${passed ? 'text-ok-700' : 'text-bad-700'}`}>
        {passed ? 'ผ่าน' : 'ยังไม่ผ่าน'}
      </T>
    </View>
  );
}

/** Big score, percentage, the OCSC verdict and the mascot's reaction. */
export function ScoreCard({
  result,
  score,
  judged,
  onShare,
  sharing,
}: {
  result: LocalResult;
  score: AttemptScore;
  judged: ExamResult | null;
  onShare: () => void;
  sharing: boolean;
}) {
  const passed = judged?.passed ?? false;
  const failed = judged ? judged.subjects.filter((s) => !s.passed) : [];
  const limit = result.timeLimitSec ?? 0;
  return (
    <Card testID="results-score" className="gap-4">
      <View className="flex-row items-center gap-4">
        <Bee mood={passed ? 'cheer' : 'think'} size={96} />
        <View className="flex-1 gap-1">
          {judged ? (
            <View testID="results-verdict" className={`self-start rounded-full px-3 py-0.5 ${passed ? 'bg-ok-50' : 'bg-honey-100'}`}>
              <T className={`text-sm font-bold ${passed ? 'text-ok-700' : 'text-honey-700'}`}>
                {passed ? 'ผ่านเกณฑ์ ก.พ.' : 'ยังไม่ผ่านเกณฑ์ ก.พ.'}
              </T>
            </View>
          ) : null}
          <View className="flex-row items-end gap-2">
            <T className="font-bold text-navy-900" style={{ fontSize: 52, lineHeight: 66 }}>
              {`${score.correct}/${score.total}`}
            </T>
            <T className="pb-2 text-2xl font-bold text-navy-500">
              {`${score.pct}%`}
            </T>
          </View>
        </View>
      </View>

      <T className="text-ink-700">
        {judged
          ? passed
            ? 'ผ่านทุกวิชาตามเกณฑ์ในครั้งเดียว แบบนี้พร้อมสอบจริงแล้ว'
            : `ต้องผ่านทุกวิชาในครั้งเดียว ยังขาดอีก: ${failed.map((s) => s.title).join(', ')}`
          : `ตอบถูก ${score.correct} จาก ${score.total} ข้อ`}
      </T>

      {limit > 0 ? (
        <View className="gap-1.5" testID="results-time">
          <View className="flex-row items-center gap-2">
            <Icon name="clock" size={18} color="#33447A" />
            <T className="flex-1 text-sm text-ink-700">
              ใช้เวลา <T className="text-sm font-bold text-navy-900">{formatClock(result.durationSec)}</T>
              {` จาก ${formatClock(limit)}`}
            </T>
            <T className="text-sm text-ink-500">{`เฉลี่ย ${formatPace(result.durationSec, score.total)}/ข้อ`}</T>
          </View>
          <View className="flex-row">
            <ProgressBar value={result.durationSec / limit} barClassName="bg-navy-500" />
          </View>
        </View>
      ) : null}

      <View className="flex-row items-center gap-3">
        <View className="flex-row items-center gap-1.5 rounded-full bg-honey-50 px-3 py-1">
          <Icon name="bolt" size={16} color="#B37F00" filled />
          <T className="text-sm font-bold text-honey-700">{`+${result.xp} XP`}</T>
        </View>
        <T className="flex-1 text-sm text-ink-500">{`ตอบ ${score.answered}/${score.total} ข้อ`}</T>
      </View>

      <Button
        testID="share-button"
        variant="ghost"
        label="แชร์ผลสอบ"
        busy={sharing}
        icon={<Icon name="share" size={20} color="#14224A" />}
        onPress={onShare}
      />
    </Card>
  );
}

function formatPace(durationSec: number, total: number): string {
  if (total <= 0) return '0:00';
  const s = Math.round(durationSec / total);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Per-subject bars with a pass-mark tick. */
export function SubjectsCard({ judged, subjects }: { judged: ExamResult; subjects: readonly SubjectInfo[] }) {
  return (
    <Card className="gap-5">
      <View className="gap-0.5">
        <T className="text-lg font-bold text-navy-900">คะแนนรายวิชา</T>
        <T className="text-sm text-ink-500">ขีดดำคือเกณฑ์ผ่านของแต่ละวิชา</T>
      </View>
      {judged.subjects.map((s) => {
        const info = subjects.find((x) => x.id === s.subjectId);
        return (
          <View key={s.subjectId} testID={`results-subject-${s.subjectId}`} className="gap-2">
            <View className="flex-row items-center gap-2">
              <T className="flex-1 font-bold text-navy-900">{info?.title ?? s.title}</T>
              <PassPill passed={s.passed} />
            </View>
            <ScoreBar pct={s.pct} passPct={s.passPct} passed={s.passed} />
            <View className="flex-row items-center">
              <T className="flex-1 text-sm text-ink-700">
                <T className="text-sm font-bold text-navy-900">{`${s.correct}/${s.total}`}</T>
                {` ข้อ · ${s.pct}%`}
              </T>
              <T className="text-sm text-ink-500">{`เกณฑ์ ${s.passPct}%`}</T>
            </View>
          </View>
        );
      })}
    </Card>
  );
}

function ScoreBar({ pct, passPct, passed }: { pct: number; passPct: number; passed: boolean }) {
  return (
    <View className="h-6 justify-center">
      <View className="h-3 overflow-hidden rounded-full bg-ink-100">
        <View className={`h-full rounded-full ${passed ? 'bg-ok-500' : 'bg-honey-400'}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      </View>
      <View
        accessibilityLabel={`เกณฑ์ผ่าน ${passPct}%`}
        className="absolute top-0 h-6 w-1 rounded-full bg-navy-900"
        style={{ left: `${passPct}%`, marginLeft: -2 }}
      />
    </View>
  );
}

/** Topics of this attempt, weakest first. */
export function TopicsCard({ exam, byTopic }: { exam: ExamInfo; byTopic: readonly TopicScore[] }) {
  const sorted = [...byTopic].sort(
    (a, b) => percent(a.correct, a.total) - percent(b.correct, b.total) || b.total - a.total || a.topicId.localeCompare(b.topicId),
  );
  return (
    <Card className="gap-3" testID="results-topics">
      <T className="text-lg font-bold text-navy-900">รายหัวข้อ</T>
      {sorted.map((t) => {
        const pct = percent(t.correct, t.total);
        const tone = pct >= 80 ? 'bg-ok-500' : pct >= 50 ? 'bg-honey-400' : 'bg-bad-500';
        return (
          <View key={t.topicId} className="gap-1">
            <View className="flex-row items-center gap-2">
              <T numberOfLines={1} className="flex-1 text-sm text-ink-900">
                {topicTitle(exam, t.topicId)}
              </T>
              <T className="text-sm font-bold text-navy-900">{`${t.correct}/${t.total}`}</T>
              <T className="w-11 text-right text-sm text-ink-500">{`${pct}%`}</T>
            </View>
            <View className="flex-row">
              <ProgressBar value={pct / 100} barClassName={tone} className="h-1.5" />
            </View>
          </View>
        );
      })}
    </Card>
  );
}

/** Up to three weak topics (under 80% in this attempt) and the drill button; praise when none. */
export function WeakCard({
  exam,
  byTopic,
  onPractise,
}: {
  exam: ExamInfo;
  byTopic: readonly TopicScore[];
  onPractise: (topicIds: string[]) => void;
}) {
  const weak = weakestTopics(
    byTopic.map((t) => ({ topicId: t.topicId, subjectId: t.subjectId, attempts: t.total, correct: t.correct })),
    3,
    { maxPct: 80 },
  );
  if (!weak.length) {
    return (
      <Card testID="results-weak" className="gap-3">
        <T className="text-lg font-bold text-navy-900">จุดที่ควรฝึกเพิ่ม</T>
        <MascotSay mood="cheer" size={72}>
          ทุกหัวข้อได้ 80% ขึ้นไป เก่งมาก!
        </MascotSay>
      </Card>
    );
  }
  return (
    <Card testID="results-weak" className="gap-3 border-honey-200 bg-honey-50">
      <View className="flex-row items-center gap-2">
        <Icon name="target" size={22} color="#B37F00" />
        <T className="flex-1 text-lg font-bold text-navy-900">จุดอ่อนที่ควรฝึก</T>
      </View>
      {weak.map((t, i) => (
        <View key={t.topicId} className="flex-row items-center gap-3 rounded-2xl bg-white px-3 py-2">
          <View className="h-7 w-7 items-center justify-center rounded-full bg-honey-100">
            <T className="text-sm font-bold text-honey-700">{i + 1}</T>
          </View>
          <T className="flex-1 text-ink-900">{topicTitle(exam, t.topicId)}</T>
          <T className="text-sm font-bold text-bad-700">{`${t.correct}/${t.attempts}`}</T>
        </View>
      ))}
      <Button
        testID="practise-weak"
        variant="honey"
        label="ฝึกจุดอ่อนเหล่านี้เลย"
        icon={<Icon name="dumbbell" size={20} color="#0C1633" />}
        onPress={() => onPractise(weak.map((t) => t.topicId))}
      />
    </Card>
  );
}

type ReviewFilter = 'all' | 'wrong' | 'blank';
const REVIEW_PAGE_SIZE = 20;

/** Every question: your answer against the correct one, with the explanation (revealed by the server). */
export function ReviewCard({
  answers,
  reveals,
  questions,
  status,
  onRetry,
}: {
  answers: readonly ScoredAnswer[];
  reveals: Readonly<Record<string, AnswerReveal>>;
  questions: ReadonlyMap<string, Question> | null;
  status: 'loading' | 'error' | 'ready';
  onRetry: () => void;
}) {
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [shownCount, setShownCount] = useState(REVIEW_PAGE_SIZE);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const wrong = answers.filter((a) => !a.correct && a.choice !== null).length;
  const blank = answers.filter((a) => a.choice === null).length;
  const rows = answers
    .map((a, i) => ({ a, n: i + 1 }))
    .filter(({ a }) => (filter === 'all' ? true : filter === 'wrong' ? !a.correct && a.choice !== null : a.choice === null));
  const visibleRows = rows.slice(0, shownCount);
  const remaining = rows.length - visibleRows.length;
  const pickFilter = (next: ReviewFilter) => {
    setFilter(next);
    setShownCount(REVIEW_PAGE_SIZE);
  };

  return (
    <Card testID="results-review" className="gap-3">
      <T className="text-lg font-bold text-navy-900">ทบทวนทุกข้อ</T>
      <View className="flex-row flex-wrap gap-2" accessibilityRole="tablist">
        <FilterChip label={`ทั้งหมด ${answers.length}`} active={filter === 'all'} onPress={() => pickFilter('all')} testID="review-filter-all" />
        <FilterChip label={`ตอบผิด ${wrong}`} active={filter === 'wrong'} onPress={() => pickFilter('wrong')} testID="review-filter-wrong" />
        <FilterChip label={`ไม่ได้ตอบ ${blank}`} active={filter === 'blank'} onPress={() => pickFilter('blank')} testID="review-filter-blank" />
      </View>
      {status === 'loading' ? <T className="py-4 text-center text-sm text-ink-500">กำลังโหลดข้อสอบ…</T> : null}
      {status === 'error' ? (
        <View className="items-center gap-2 py-3">
          <T className="text-sm text-ink-700">โหลดข้อสอบไม่สำเร็จ</T>
          <Button variant="ghost" label="ลองอีกครั้ง" onPress={onRetry} />
        </View>
      ) : null}
      {status === 'ready' && questions
        ? visibleRows.map(({ a, n }) => {
            const q = questions.get(a.questionId);
            const reveal = reveals[a.questionId];
            if (!q || !reveal) return null;
            const isOpen = !!open[a.questionId];
            return (
              <ReviewRow
                key={a.questionId}
                n={n}
                answer={a}
                question={q}
                reveal={reveal}
                open={isOpen}
                onToggle={() => setOpen((o) => ({ ...o, [a.questionId]: !isOpen }))}
              />
            );
          })
        : null}
      {status === 'ready' && questions && remaining > 0 ? (
        <Button
          variant="ghost"
          label={`แสดงเพิ่ม (${Math.min(REVIEW_PAGE_SIZE, remaining)} จากอีก ${remaining} ข้อ)`}
          onPress={() => setShownCount((c) => c + REVIEW_PAGE_SIZE)}
          testID="review-more"
        />
      ) : null}
      {status === 'ready' && rows.length === 0 ? (
        <T className="py-3 text-center text-sm text-ink-500">{filter === 'wrong' ? 'ไม่มีข้อที่ตอบผิด' : 'ตอบครบทุกข้อ'}</T>
      ) : null}
    </Card>
  );
}

function FilterChip({ label, active, onPress, testID }: { label: string; active: boolean; onPress: () => void; testID: string }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={`min-h-11 justify-center rounded-full border-2 px-4 ${active ? 'border-navy-800 bg-navy-800' : 'border-ink-100 bg-white active:bg-navy-50'}`}
    >
      <T className={`text-sm font-bold ${active ? 'text-white' : 'text-navy-800'}`}>{label}</T>
    </Pressable>
  );
}

function ReviewRow({
  n,
  answer,
  question,
  reveal,
  open,
  onToggle,
}: {
  n: number;
  answer: ScoredAnswer;
  question: Question;
  reveal: AnswerReveal;
  open: boolean;
  onToggle: () => void;
}) {
  const blank = answer.choice === null;
  const badge = answer.correct ? 'bg-ok-500' : blank ? 'bg-ink-300' : 'bg-bad-500';
  const stateFor = (i: number): AnswerState => {
    if (i === reveal.answerIndex) return answer.correct ? 'correct' : 'reveal';
    if (i === answer.choice) return 'wrong';
    return 'dim';
  };
  return (
    <View testID={`review-${n}`} className="overflow-hidden rounded-2xl border border-ink-100">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`ข้อ ${n} ${answer.correct ? 'ถูก' : blank ? 'ไม่ได้ตอบ' : 'ผิด'}`}
        onPress={onToggle}
        className={`min-h-14 flex-row items-center gap-3 px-3 py-2 ${open ? 'bg-navy-50' : 'bg-white active:bg-navy-50'}`}
      >
        <View className={`h-8 w-8 items-center justify-center rounded-lg ${badge}`}>
          <T className="text-sm font-bold text-white">{n}</T>
        </View>
        {open ? (
          <T className={`flex-1 text-sm font-bold ${answer.correct ? 'text-ok-700' : blank ? 'text-ink-700' : 'text-bad-700'}`}>
            {answer.correct ? 'ตอบถูก' : blank ? 'ไม่ได้ตอบ' : 'ตอบผิด'}
          </T>
        ) : (
          <T numberOfLines={2} className="flex-1 text-sm text-ink-900" {...mathText(stripHighlights(question.prompt), 'text-sm text-ink-900')} />
        )}
        <Icon name={answer.correct ? 'check' : blank ? 'info' : 'close'} size={18} color={answer.correct ? '#12805C' : blank ? '#687089' : '#D64545'} />
      </Pressable>
      {open ? (
        <View className="gap-3 border-t border-ink-100 bg-cream p-3">
          <QuestionBody question={question} testID={`review-${n}-question`} />
          <View className="gap-2">
            {question.choices.map((c, i) => (
              <AnswerCard key={i} index={i} text={c} state={stateFor(i)} disabled testID={`review-${n}-choice-${i}`} />
            ))}
          </View>
          <T className="text-sm text-ink-700">
            {blank ? 'ไม่ได้ตอบ' : `คุณตอบ ${CHOICE_LETTERS[answer.choice!]}`}
            {` · เฉลย ${CHOICE_LETTERS[reveal.answerIndex]}`}
          </T>
          <View className="flex-row gap-2 rounded-2xl bg-white p-3">
            <Icon name="bulb" size={20} color="#B37F00" />
            <RichText text={reveal.explanation} className="flex-1 text-sm text-ink-700" />
          </View>
          <TutorButtons questionId={question.id} testID={`review-${n}-tutor`} />
        </View>
      ) : null}
    </View>
  );
}

