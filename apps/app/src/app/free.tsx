import type { FreeRound, FreeRoundCheckResponse, FreeRoundResponse } from '@beeready/shared';
import { Link } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { AnswerCard, QuestionBody, type AnswerState } from '@/components/question';
import { Button, Card, ErrorState, Loading, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { captureRef } from '@/lib/ref';

/** "1 วัน 04:05:09" / "04:05:09" until the round ends. */
function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const hh = String(Math.floor((s % 86400) / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${d ? `${d} วัน ` : ''}${hh}:${mm}:${ss}`;
}

/**
 * รอบฟรี (/free): the public free round. One permanent link or QR code, no sign-in: 5 questions
 * that change every 2 days, each checked on the server (the answers never reach the browser before
 * the learner answers). Keeps the ?ref= tag of the link for the sign-up that follows.
 */
export default function FreeRoundScreen() {
  const [data, setData] = useState<FreeRoundResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [which, setWhich] = useState<'current' | 'previous'>('current');
  const [skew, setSkew] = useState(0);
  const [left, setLeft] = useState(0);

  useEffect(() => {
    captureRef();
  }, []);

  function load() {
    setFailed(false);
    api
      .freeRound()
      .then((d) => {
        setData(d);
        setSkew(d.now - Date.now());
      })
      .catch(() => setFailed(true));
  }
  useEffect(load, []);

  // Countdown to the end of the open round; at zero the next round is fetched.
  const endsAt = data?.current.endsAt ?? 0;
  useEffect(() => {
    if (!endsAt) return;
    let reloaded = false;
    const tick = () => {
      const ms = endsAt - (Date.now() + skew);
      setLeft(ms);
      if (ms <= 0 && !reloaded) {
        reloaded = true;
        setWhich('current');
        load();
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [endsAt, skew]);

  const round: FreeRound | null = data ? (which === 'previous' && data.previous ? data.previous : data.current) : null;

  return (
    <Screen testID="free-round-screen">
      <View className="gap-4 pt-4">
        <View className="gap-1 px-1">
          <T className="text-2xl font-bold text-navy-900" accessibilityRole="header">
            🎁 ทดลองฟรี 5 ข้อ
          </T>
          <T className="text-sm text-ink-500">ไม่ต้องสมัคร ไม่ต้องล็อกอิน ทำแล้วดูเฉลยได้ทันที</T>
        </View>

        {failed ? <ErrorState message="โหลดข้อสอบไม่สำเร็จ" onRetry={load} /> : !data || !round ? <Loading /> : (
          <>
            <Card className="gap-1" testID="free-round-timer">
              <T className="text-sm text-ink-500">ชุดใหม่ทุก 2 วัน · รอบนี้เหลือเวลา</T>
              <T className="text-2xl font-bold text-navy-900" testID="free-round-countdown">{countdown(left)}</T>
            </Card>

            {data.previous ? (
              <View className="flex-row gap-2">
                <Button testID="free-tab-current" size="md" className="flex-1" variant={which === 'current' ? 'primary' : 'ghost'} label="รอบนี้" onPress={() => setWhich('current')} />
                <Button testID="free-tab-previous" size="md" className="flex-1" variant={which === 'previous' ? 'primary' : 'ghost'} label="รอบก่อน" onPress={() => setWhich('previous')} />
              </View>
            ) : null}

            <RoundPlayer key={round.round} round={round} />
          </>
        )}
      </View>
    </Screen>
  );
}

function RoundPlayer({ round }: { round: FreeRound }) {
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<FreeRoundCheckResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [correct, setCorrect] = useState(0);

  const total = round.questions.length;
  const q = round.questions[index];

  if (!q) {
    return (
      <Card className="gap-3" testID="free-round-done">
        <T className="text-xl font-bold text-navy-900">
          ได้ {correct}/{total} ข้อ
        </T>
        <T className="text-sm text-ink-700">สมัครเพื่อฝึกต่อ ตามความคืบหน้า และรับสิทธิ์ใช้ฟรีสำหรับผู้ใช้กลุ่มแรก</T>
        <Link href="/welcome" asChild>
          <Button testID="free-round-signup" label="สมัครเพื่อเริ่มฝึกต่อ" />
        </Link>
      </Card>
    );
  }

  async function check(choice: number) {
    setPicked(choice);
    setBusy(true);
    setError(false);
    try {
      const r = await api.freeRoundCheck(round.round, q.id, choice);
      setResult(r);
      if (r.correct) setCorrect((n) => n + 1);
    } catch {
      setPicked(null);
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  function next() {
    setIndex((i) => i + 1);
    setPicked(null);
    setResult(null);
  }

  const stateOf = (i: number): AnswerState => {
    if (!result) return picked === i ? 'selected' : 'idle';
    if (i === result.answerIndex) return picked === i ? 'correct' : 'reveal';
    return picked === i ? 'wrong' : 'dim';
  };

  return (
    <View className="gap-4" testID="free-round-player">
      <T className="px-1 text-sm font-bold text-ink-500">
        ข้อ {index + 1}/{total}
      </T>
      <QuestionBody question={q} />
      <View className="gap-2">
        {q.choices.map((c, i) => (
          <AnswerCard key={i} index={i} text={c} state={stateOf(i)} disabled={busy || !!result} onPress={() => check(i)} testID={`free-choice-${i}`} />
        ))}
      </View>
      {error ? <T className="text-sm text-bad-700" accessibilityRole="alert">ตรวจคำตอบไม่สำเร็จ ลองอีกครั้ง</T> : null}
      {result ? (
        <>
          <Card className="gap-1" testID="free-round-explanation">
            <T className="font-bold text-navy-900">{result.correct ? 'ถูกต้อง 🎉' : 'ยังไม่ถูก'}</T>
            <T className="text-sm text-ink-700">{result.explanation}</T>
          </Card>
          <Button testID="free-round-next" label={index + 1 < total ? 'ข้อถัดไป' : 'ดูผล'} onPress={next} />
        </>
      ) : null}
    </View>
  );
}
