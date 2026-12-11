import type { QuestionPack } from '@beeready/shared';
import { Link } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Card, T } from '@/components/ui';
import { getApiOrigin } from '@/lib/config';

const PACK_URL = '/packs/sample-5.json';
const THAI_LETTERS = ['ก', 'ข', 'ค', 'ง'];

function formatClock(sec: number) {
  const s = Math.max(0, sec);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export default function Practice() {
  const [pack, setPack] = useState<QuestionPack | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [current, setCurrent] = useState(0);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    fetch(`${getApiOrigin()}${PACK_URL}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<QuestionPack>;
      })
      .then((p) => {
        setPack(p);
        setAnswers(p.questions.map(() => null));
        setDeadline(Date.now() + p.timeLimitSec * 1000);
      })
      .catch((e) => setLoadError(String(e)));
  }, []);

  useEffect(() => {
    if (!deadline || submitted) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [deadline, submitted]);

  const remaining = deadline ? Math.ceil((deadline - now) / 1000) : 0;
  useEffect(() => {
    if (deadline && remaining <= 0 && !submitted) setSubmitted(true);
  }, [deadline, remaining, submitted]);

  const choose = useCallback(
    (choice: number) => {
      if (submitted) return;
      setAnswers((a) => a.map((v, i) => (i === current ? choice : v)));
    },
    [current, submitted],
  );

  const score = useMemo(
    () => (pack ? pack.questions.reduce((n, q, i) => n + (answers[i] === q.answerIndex ? 1 : 0), 0) : 0),
    [pack, answers],
  );

  if (loadError) {
    return (
      <Centered>
        <T className="text-red-700">โหลดชุดข้อสอบไม่สำเร็จ: {loadError}</T>
      </Centered>
    );
  }
  if (!pack) {
    return (
      <Centered>
        <ActivityIndicator color="#E0A200" />
        <T className="text-ink-700">กำลังโหลดชุดข้อสอบ…</T>
      </Centered>
    );
  }

  const q = pack.questions[current]!;
  const answeredCount = answers.filter((a) => a !== null).length;
  const lowTime = remaining <= 30 && !submitted;

  return (
    <SafeAreaView className="flex-1 bg-honey-50">
      {/* Top bar: title, timer, progress */}
      <View className="flex-row items-center justify-between border-b border-ink-500/10 bg-white px-4 py-3">
        <Link href="/" className="pr-3">
          <T className="text-base text-honey-700">‹ กลับ</T>
        </Link>
        <T className="flex-1 text-sm text-ink-700" numberOfLines={1}>
          {pack.title}
        </T>
        <View className={`rounded-lg px-3 py-1 ${lowTime ? 'bg-red-100' : 'bg-honey-100'}`}>
          <T
            className={`text-lg font-bold ${lowTime ? 'text-red-700' : 'text-ink-900'}`}
            accessibilityLabel="เวลาที่เหลือ"
            testID="timer"
          >
            {submitted ? 'หมดเวลา/ส่งแล้ว' : formatClock(remaining)}
          </T>
        </View>
      </View>

      {/* Phone: stacked. Tablet/desktop (md: >= 768px): question list beside the question. */}
      <View className="flex-1 md:flex-row">
        {/* Question list. Phone: horizontal chips. Tablet: sidebar with topics. */}
        <View className="border-b border-ink-500/10 bg-white md:w-80 md:border-b-0 md:border-r">
          <ScrollView
            horizontal
            className="md:hidden"
            contentContainerClassName="gap-2 px-4 py-3"
            showsHorizontalScrollIndicator={false}
          >
            {pack.questions.map((item, i) => (
              <QuestionChip
                key={item.id}
                index={i}
                active={i === current}
                answered={answers[i] !== null}
                correct={submitted ? answers[i] === item.answerIndex : undefined}
                onPress={() => setCurrent(i)}
              />
            ))}
          </ScrollView>
          <ScrollView className="hidden md:flex" contentContainerClassName="gap-2 p-4" testID="question-list">
            <T className="mb-1 text-sm font-bold text-ink-500">
              รายการข้อสอบ · ตอบแล้ว {answeredCount}/{pack.questions.length}
            </T>
            {pack.questions.map((item, i) => (
              <Pressable
                key={item.id}
                onPress={() => setCurrent(i)}
                className={`flex-row items-center gap-3 rounded-xl p-3 ${
                  i === current ? 'bg-honey-100' : 'active:bg-honey-50'
                }`}
              >
                <QuestionChip
                  index={i}
                  active={i === current}
                  answered={answers[i] !== null}
                  correct={submitted ? answers[i] === item.answerIndex : undefined}
                />
                <View className="flex-1">
                  <T className="text-xs text-ink-500" numberOfLines={1}>
                    {item.topic}
                  </T>
                  <T className="text-sm" numberOfLines={2}>
                    {item.prompt}
                  </T>
                </View>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        {/* Question */}
        <ScrollView className="flex-1" contentContainerClassName="mx-auto w-full max-w-2xl gap-4 p-5">
          <T className="text-sm text-ink-500">
            ข้อ {current + 1} จาก {pack.questions.length} · {q.topic}
          </T>
          <T className="text-xl font-bold leading-relaxed">{q.prompt}</T>

          <View className="gap-3">
            {q.choices.map((choice, ci) => {
              const picked = answers[current] === ci;
              const isAnswer = ci === q.answerIndex;
              let tone = picked ? 'border-honey-500 bg-honey-100' : 'border-ink-500/20 bg-white';
              if (submitted && isAnswer) tone = 'border-green-600 bg-green-50';
              else if (submitted && picked) tone = 'border-red-600 bg-red-50';
              return (
                <Pressable
                  key={ci}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: picked }}
                  onPress={() => choose(ci)}
                  className={`flex-row items-start gap-3 rounded-xl border-2 p-4 active:opacity-80 ${tone}`}
                >
                  <T className="text-base font-bold text-honey-700">{THAI_LETTERS[ci]}.</T>
                  <T className="flex-1 text-base leading-relaxed">{choice}</T>
                </Pressable>
              );
            })}
          </View>

          {submitted ? (
            <Card className="gap-1 bg-honey-50">
              <T className="text-sm font-bold">เฉลย</T>
              <T className="text-sm leading-relaxed text-ink-700">{q.explanation}</T>
            </Card>
          ) : null}

          <View className="flex-row gap-3">
            <Button
              variant="ghost"
              className="flex-1"
              label="ก่อนหน้า"
              disabled={current === 0}
              onPress={() => setCurrent((c) => Math.max(0, c - 1))}
            />
            {current < pack.questions.length - 1 ? (
              <Button className="flex-1" label="ถัดไป" onPress={() => setCurrent((c) => c + 1)} />
            ) : (
              <Button
                className="flex-1"
                label={submitted ? 'ส่งแล้ว' : 'ส่งคำตอบ'}
                disabled={submitted}
                onPress={() => setSubmitted(true)}
              />
            )}
          </View>

          {submitted ? (
            <Card className="items-center gap-1" testID="result">
              <T className="text-sm text-ink-500">คะแนนของคุณ</T>
              <T className="text-4xl font-bold">
                {score} / {pack.questions.length}
              </T>
            </Card>
          ) : null}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

function QuestionChip(props: {
  index: number;
  active: boolean;
  answered: boolean;
  correct?: boolean;
  onPress?: () => void;
}) {
  const { index, active, answered, correct, onPress } = props;
  let tone = answered ? 'bg-honey-400' : 'bg-honey-50 border border-ink-500/20';
  if (correct === true) tone = 'bg-green-500';
  if (correct === false) tone = 'bg-red-400';
  const chip = (
    <View
      className={`h-10 w-10 items-center justify-center rounded-full ${tone} ${active ? 'border-2 border-ink-900' : ''}`}
    >
      <T className="text-base font-bold">{index + 1}</T>
    </View>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={`ข้อ ${index + 1}`} onPress={onPress}>
      {chip}
    </Pressable>
  ) : (
    chip
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <View className="flex-1 items-center justify-center gap-3 bg-honey-50 p-6">{children}</View>;
}
