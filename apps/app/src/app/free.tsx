import {
  type BillingStatus,
  type FreeRound,
  type FreeRoundGradeResponse,
  type FreeRoundResponse,
  DEFAULT_PRICING,
  type PromoResponse,
} from '@beeready/shared';
import { Link } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';

import { Bee, ChoiceRow, FreeButton, FreeHeader, Prompt, Tag } from '@/components/free/parts';
import { C, SIGNUP_TEXTS } from '@/components/free/tokens';
import { CHOICE_LETTERS, QuestionBody } from '@/components/question';
import { ErrorState, Loading, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { findSubject, getExam } from '@/lib/content';
import { captureRef } from '@/lib/ref';

/** "04:05:09" until the round ends. */
function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

type Stage = 'intro' | 'test' | 'result';

/**
 * รอบฟรี (/free): the public free round. One permanent link or QR code, no sign-in: 10 questions a
 * day, intro → test → result. The whole set is graded on the server at the end and shows the right
 * answers but not the reasons: "อยากรู้เหตุผล? ลงทะเบียนใช้ฟรีเลย" leads to sign-up and the paid plans.
 */
export default function FreeRoundScreen() {
  const [data, setData] = useState<FreeRoundResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [skew, setSkew] = useState(0);
  const [left, setLeft] = useState(0);
  const [stage, setStage] = useState<Stage>('intro');
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [index, setIndex] = useState(0);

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
        setAnswers(d.current.questions.map(() => null));
      })
      .catch(() => setFailed(true));
  }
  useEffect(load, []);

  // Countdown to the end of the open round; at zero the next round is fetched and the visitor starts over.
  const endsAt = data?.current.endsAt ?? 0;
  useEffect(() => {
    if (!endsAt) return;
    let reloaded = false;
    const tick = () => {
      const ms = endsAt - (Date.now() + skew);
      setLeft(ms);
      if (ms <= 0 && !reloaded) {
        reloaded = true;
        setStage('intro');
        setIndex(0);
        load();
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [endsAt, skew]);

  const round = data?.current ?? null;

  return (
    <Screen testID="free-round-screen">
      <View className="mx-auto w-full max-w-[1040px] flex-1">
        <FreeHeader />
        {failed ? (
          <ErrorState message="โหลดข้อสอบไม่สำเร็จ" onRetry={load} />
        ) : !round ? (
          <Loading />
        ) : stage === 'intro' ? (
          <Intro left={left} onStart={() => { setAnswers(round.questions.map(() => null)); setIndex(0); setStage('test'); }} />
        ) : stage === 'test' ? (
          <Test
            round={round}
            index={index}
            answers={answers}
            onPick={(c) => setAnswers((a) => a.map((v, i) => (i === index ? c : v)))}
            onBack={() => setIndex((i) => Math.max(0, i - 1))}
            onNext={() => setIndex((i) => i + 1)}
            onSubmit={() => setStage('result')}
          />
        ) : (
          <Result round={round} answers={answers} />
        )}
      </View>
    </Screen>
  );
}

function Tile({ big, small }: { big: string; small: string }) {
  return (
    <View style={{ backgroundColor: C.card }} className="flex-1 items-center rounded-2xl px-2 py-3.5">
      <T className="text-3xl font-bold" style={{ color: C.cocoa }}>{big}</T>
      <T className="text-sm" style={{ color: C.muted }}>{small}</T>
    </View>
  );
}

function Intro({ left, onStart }: { left: number; onStart: () => void }) {
  return (
    <View className="flex-1 items-center" testID="free-round-intro">
      <View className="mt-auto items-center">
        <Bee size={140} />
        <Tag className="mt-1.5 self-center">BeeReady to be a teacher</Tag>
        <T className="mt-3 text-center text-3xl font-bold md:text-5xl" style={{ color: C.cocoa }} accessibilityRole="header">
          ข้อสอบครู ฟรี 10 ข้อ!{'\n'}ลองทำเลย
        </T>
        <T className="mt-3 max-w-[560px] text-center text-base" style={{ color: C.cocoa }}>
          ไม่ต้องสมัคร ไม่ต้องล็อกอิน ทำให้ครบทั้งชุด แล้วดูเฉลยตอนจบ
        </T>
        <View style={{ backgroundColor: C.honeySoft, borderColor: C.cocoa }} className="mt-4 rounded-full border-2 px-5 py-2">
          <T className="font-bold" style={{ color: C.cocoa }}>💛 เก่งขึ้นวันละ 1%</T>
        </View>
      </View>
      <View className="mt-6 w-full max-w-[520px] flex-row gap-2.5">
        <Tile big="10" small="ข้อ / วัน" />
        <Tile big="4" small="วิชา" />
        <Tile big="60%" small="เกณฑ์ผ่าน" />
      </View>
      <View className="mt-auto w-full max-w-[420px] items-center gap-3 pb-4 pt-6">
        <FreeButton label="เริ่มทำ" onPress={onStart} testID="free-round-start" className="w-full" />
        <T className="text-sm" style={{ color: C.muted }} testID="free-round-countdown">⏱ ชุดใหม่เปิดใน {countdown(left)}</T>
      </View>
    </View>
  );
}

function Test({
  round,
  index,
  answers,
  onPick,
  onBack,
  onNext,
  onSubmit,
}: {
  round: FreeRound;
  index: number;
  answers: (number | null)[];
  onPick: (choice: number) => void;
  onBack: () => void;
  onNext: () => void;
  onSubmit: () => void;
}) {
  const total = round.questions.length;
  const q = round.questions[index]!;
  const last = index === total - 1;
  const picked = answers[index];
  return (
    <View className="mx-auto min-h-[640px] w-full max-w-[760px] flex-1 pb-6 pt-2" testID="free-round-player">
      <View className="flex-row items-center justify-between">
        <Tag>ลองฟรี</Tag>
        <T className="text-xl font-bold" style={{ color: C.cocoa }} testID="free-round-count">ข้อ {index + 1} / {total}</T>
      </View>
      <View className="mt-2.5 h-2 overflow-hidden rounded-full" style={{ backgroundColor: '#E6D8B8' }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: total, now: index + 1 }}>
        <View className="h-full rounded-full" style={{ backgroundColor: C.cocoa, width: `${((index + 1) / total) * 100}%` }} />
      </View>
      <View className="mt-7 gap-4">
        {q.table ? <QuestionBody question={q} /> : <Prompt passage={q.passage} prompt={q.prompt} />}
        <View accessibilityRole="radiogroup">
          {q.choices.map((c, i) => (
            <ChoiceRow key={i} letter={CHOICE_LETTERS[i] ?? String(i + 1)} text={c} picked={picked === i} onPress={() => onPick(i)} testID={`free-choice-${i}`} />
          ))}
        </View>
      </View>
      <View className="mt-auto flex-row gap-3 pt-8">
        <FreeButton label="ย้อนกลับ" variant="ghost" disabled={index === 0} onPress={onBack} testID="free-round-back" className="flex-1 md:flex-none" />
        <View className="flex-1 md:flex-none">
          {last ? (
            <FreeButton label="ส่งคำตอบ" onPress={onSubmit} testID="free-round-submit" disabled={picked == null} />
          ) : (
            <FreeButton label="ถัดไป" onPress={onNext} testID="free-round-next" disabled={picked == null} />
          )}
        </View>
      </View>
    </View>
  );
}

const plain = (s: string) => s.replace(/\*\*/g, '');

function Result({ round, answers }: { round: FreeRound; answers: (number | null)[] }) {
  const [graded, setGraded] = useState<FreeRoundGradeResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [promo, setPromo] = useState<PromoResponse | null>(null);
  const [prices, setPrices] = useState<BillingStatus['prices'] | null>(null);
  const text = useMemo(() => SIGNUP_TEXTS[Math.floor(Math.random() * SIGNUP_TEXTS.length)]!, []);

  function grade() {
    setFailed(false);
    api.freeRoundGrade(round.round, answers).then(setGraded).catch(() => setFailed(true));
  }
  useEffect(grade, []);
  useEffect(() => {
    api.promo(null).then(setPromo).catch(() => setPromo(null));
    api.billingStatus().then((b) => setPrices(b.prices)).catch(() => setPrices(null));
  }, []);

  if (failed) return <ErrorState message="ตรวจคำตอบไม่สำเร็จ" onRetry={grade} />;
  if (!graded) return <Loading label="กำลังตรวจคำตอบ…" />;

  const exam = getExam();
  const results = graded.results;
  const right = results.filter((r) => r.correct).length;
  const pct = Math.round((right / results.length) * 100);
  const bySubject = new Map<string, { right: number; total: number }>();
  round.questions.forEach((q, i) => {
    const s = bySubject.get(q.subjectId) ?? { right: 0, total: 0 };
    s.total += 1;
    if (results[i]?.correct) s.right += 1;
    bySubject.set(q.subjectId, s);
  });
  const subjects = [...bySubject].map(([id, v]) => ({ name: findSubject(exam, id)?.shortTitle ?? id, ...v }));

  return (
    <View className="pb-10" testID="free-round-done">
      <View className="flex-row items-center gap-2 pt-1">
        <Tag>ผลการลอง</Tag>
        <T className="text-sm" style={{ color: C.muted }}>ชุดวันนี้ · {results.length} ข้อ</T>
      </View>

      <View style={{ backgroundColor: C.cocoa }} className="mt-4 gap-5 rounded-[28px] p-6 md:flex-row md:gap-10 md:p-9">
        <View className="flex-row items-center gap-4 md:block">
          <View className="h-28 w-28 items-center justify-center rounded-full border-[10px] md:hidden" style={{ borderColor: C.honey, borderLeftColor: '#ffffff33' }}>
            <T className="text-2xl font-bold" style={{ color: C.honey }}>{pct}%</T>
          </View>
          <View className="gap-1">
            <Tag>คะแนน</Tag>
            <T className="hidden text-8xl font-bold md:flex" style={{ color: C.honey }} testID="free-round-score">{pct}%</T>
            <T className="text-lg font-bold md:text-base md:font-normal" style={{ color: '#fff' }}>ถูก {right} จาก {results.length} ข้อ</T>
            <T className="text-sm" style={{ color: '#fff', opacity: 0.8 }}>{pct >= 60 ? 'ผ่านเกณฑ์ 60%' : 'เกณฑ์ผ่าน 60%'}</T>
          </View>
        </View>
        <View className="flex-1 gap-3">
          <Tag>คะแนนรายวิชา</Tag>
          <View className="flex-row flex-wrap gap-2 md:hidden">
            {subjects.map((s) => (
              <View key={s.name} className="rounded-full px-3 py-1.5" style={{ backgroundColor: s.right / s.total < 0.6 ? C.warn : '#ffffff1f' }}>
                <T className="text-sm" style={{ color: '#fff' }}>{s.name} {s.right}/{s.total}</T>
              </View>
            ))}
          </View>
          <View className="hidden gap-3 md:flex">
            {subjects.map((s) => (
              <View key={s.name}>
                <View className="flex-row justify-between"><T className="text-sm" style={{ color: '#fff' }}>{s.name}</T><T className="text-sm" style={{ color: '#fff' }}>{s.right}/{s.total}</T></View>
                <View className="mt-1 h-2.5 overflow-hidden rounded-full bg-white">
                  <View className="h-full rounded-full" style={{ width: `${(s.right / s.total) * 100}%`, backgroundColor: s.right / s.total < 0.6 ? C.warn : C.honey }} />
                  <View className="absolute bottom-0 top-0 w-0.5" style={{ left: '60%', backgroundColor: C.cocoa, opacity: 0.4 }} />
                </View>
              </View>
            ))}
            <T className="text-xs" style={{ color: '#fff', opacity: 0.7 }}>เส้น 60% = เกณฑ์ผ่าน · สีส้ม = ควรฝึกเพิ่ม</T>
          </View>
        </View>
      </View>

      <View className="mt-9"><Tag className="px-3 py-1">เฉลยคำตอบ</Tag></View>
      <View className="mt-3 border-t-[1.5px]" style={{ borderColor: C.cocoa }}>
        {round.questions.map((q, i) => {
          const r = results[i]!;
          const mine = answers[i];
          return (
            <View key={q.id} className="flex-row items-center gap-3 border-b px-1 py-3" style={{ borderColor: '#4A2C1C33', backgroundColor: r.correct ? 'transparent' : '#E5484D0D' }} testID={`free-answer-${i}`}>
              <T className="w-9 text-xl font-bold" style={{ color: C.cocoa }}>{String(i + 1).padStart(2, '0')}</T>
              <View className="flex-1">
                <T className="text-base" style={{ color: C.cocoa }} numberOfLines={2}>{plain(q.prompt)}</T>
                <T className="text-xs" style={{ color: C.muted }}>
                  {!r.correct ? `คำตอบของคุณ: ${mine == null ? '—' : CHOICE_LETTERS[mine]} · ` : ''}คำตอบที่ถูก: {CHOICE_LETTERS[r.answerIndex]}. {q.choices[r.answerIndex]}
                </T>
              </View>
              <T className="text-lg font-bold" style={{ color: r.correct ? C.ok : C.bad }} accessibilityLabel={r.correct ? 'ถูก' : 'ผิด'}>{r.correct ? '✓' : '✗'}</T>
            </View>
          );
        })}
      </View>

      <SignupBox title={text.title} sub={text.sub} button={text.button} />
      <Plans promo={promo} prices={prices} />
    </View>
  );
}

/** The bee-bubble sign-up box. */
function SignupBox({ title, sub, button }: { title: string; sub: string; button: string }) {
  return (
    <View style={{ backgroundColor: C.honey, borderColor: C.cocoa, boxShadow: `0 6px 0 ${C.cocoa}` }} className="mt-7 rounded-[28px] border-2 px-3.5 pb-4 pt-4 md:flex-row md:items-center md:gap-5 md:px-6 md:py-5" testID="free-round-signup-box">
      <View className="absolute right-4 top-[-34px] md:static md:-my-6 md:ml-1"><Bee size={96} /></View>
      <View style={{ borderColor: C.cocoa }} className="flex-1 gap-3 rounded-[22px] border-2 bg-white p-4 md:flex-row md:items-center md:justify-between md:gap-6 md:px-6">
        <View className="flex-1 gap-1 pr-14 md:pr-0">
          <T className="text-xl font-bold" style={{ color: C.cocoa }}>{title}</T>
          <T className="text-sm" style={{ color: '#6a5646' }}>{sub}</T>
        </View>
        <Link href="/kru/register" asChild>
          <FreeButton label={button} variant="honey" testID="free-round-signup" className="md:min-w-[180px]" />
        </Link>
      </View>
    </View>
  );
}

function Plans({ promo, prices }: { promo: PromoResponse | null; prices: BillingStatus['prices'] | null }) {
  const year = prices?.year ?? { list: DEFAULT_PRICING.yearList, price: DEFAULT_PRICING.year };
  const month = prices?.month ?? { list: DEFAULT_PRICING.month, price: DEFAULT_PRICING.month };
  const rows = [
    { key: 'trial', name: promo ? `ทดลองฟรี ${promo.left > 0 ? promo.days : promo.trialDays} วัน` : 'ทดลองฟรี 30 วัน', price: '฿0', note: `${(promo?.spots ?? 1000).toLocaleString('th-TH')} คนแรก · ไม่ต้องใส่บัตร`, perks: ['ฝึกไม่จำกัด ทุกภาค', 'เหตุผลครบทุกข้อ', 'ไม่ต้องใส่บัตร'] },
    { key: 'year', name: 'รายปี · คุ้มสุด', price: `฿${year.price}`, note: `ปกติ ${year.list} ฿${year.price < 365 ? ' · ไม่ถึงวันละบาท' : ''}`, perks: ['ทุกอย่างในรายเดือน', 'แฟ้มสะสมงาน + สัมภาษณ์'], best: true },
    { key: 'month', name: 'รายเดือน', price: `฿${month.price}`, note: 'จ่ายครั้งเดียว ไม่ต่ออายุเอง', perks: ['ฝึกไม่จำกัด ทุกภาค', 'ไม่ต้องยกเลิก'] },
  ];
  return (
    <View style={{ backgroundColor: C.honey, borderColor: C.cocoa, boxShadow: `0 7px 0 ${C.cocoa}` }} className="mt-9 gap-3 rounded-[32px] border-2 p-5 md:p-10" testID="free-round-plans">
      {promo && promo.left > 0 ? (
        <View style={{ backgroundColor: C.cocoa }} className="self-start rounded-full px-3.5 py-1">
          <T className="text-sm font-bold" style={{ color: C.honey }} testID="free-round-spots">เหลือสิทธิ์ {promo.left.toLocaleString('th-TH')} จาก {promo.spots.toLocaleString('th-TH')} ที่นั่งแรก</T>
        </View>
      ) : null}
      <T className="text-2xl font-bold md:text-4xl" style={{ color: C.cocoa }}>ฝึกต่อได้ไม่จำกัด ฟรี {promo && promo.left > 0 ? promo.days : (promo?.trialDays ?? 30)} วันแรก</T>
      <T style={{ color: C.cocoa }}>สมัครวันนี้ รับสิทธิ์ใช้ครบทุกภาค ก ข ค ไม่ต้องใส่บัตร</T>
      <View className="my-2 gap-2.5 md:flex-row md:gap-4">
        {rows.map((p) => (
          <View key={p.key} className={`rounded-2xl border-2 p-4 md:flex-1 md:rounded-[22px] md:p-6 ${p.best ? 'bg-white' : ''}`} style={{ borderColor: C.cocoa, backgroundColor: p.best ? '#fff' : C.cream, ...(p.best ? { borderWidth: 4 } : null) }}>
            <View className="flex-row items-center justify-between md:block">
              <View className="flex-1 md:flex-none">
                <T className="font-bold" style={{ color: C.cocoa }}>{p.name}</T>
                <T className="text-sm md:order-3" style={{ color: C.muted }}>{p.note}</T>
              </View>
              <T className="text-2xl font-bold md:text-5xl" style={{ color: C.cocoa }}>{p.price}</T>
            </View>
            <View className="mt-2 hidden gap-0.5 md:flex">
              {p.perks.map((x) => <T key={x} className="text-sm" style={{ color: C.cocoa }}>• {x}</T>)}
            </View>
          </View>
        ))}
      </View>
      <Link href="/kru/register" asChild>
        <FreeButton label={`สมัครรับสิทธิ์ ${promo && promo.left > 0 ? promo.days : (promo?.trialDays ?? 30)} วันฟรี`} testID="free-round-plans-signup" className="self-stretch md:self-start" />
      </Link>
    </View>
  );
}
