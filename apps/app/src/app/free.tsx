import { funnel } from '@/lib/funnel';
import {
  type BillingStatus,
  type FreePlayerProfile,
  type FreeRankResponse,
  type FreeRound,
  type FreeRoundGradeResponse,
  type FreeRoundResponse,
  DEFAULT_PRICING,
  DEFAULT_PROMO,
  FREE_ROUND_QUESTIONS,
  KRU_CATALOG,
  PASS_DAYS,
  type PromoResponse,
  kruSubject,
} from '@beeready/shared';
import { Link } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Animated, Platform, Pressable, useWindowDimensions, View } from 'react-native';

import { Byline } from '@/components/bee/layout';
import { LineAsk, LineAskBar } from '@/components/bee/line-ask';
import { useGrow } from '@/components/bee/motion';
import { Burst, Fx, FxStyle, Sparks, Twinkles, useCountUp } from '@/components/free/motion';
import { mathText } from '@/components/math-text';
import { Bee, ChoiceRow, FreeButton, FreeHeader, Prompt, Tag } from '@/components/free/parts';
import { Prescreen } from '@/components/free/prescreen';
import { RankBoard, RankHead, RankLock } from '@/components/free/ranking';
import { C, SIGNUP_TEXTS } from '@/components/free/tokens';
import { CHOICE_LETTERS, QuestionBody } from '@/components/question';
import { ErrorState, Loading, Screen } from '@/components/ui';
import { T } from '@/components/free/text';
import { api } from '@/lib/api';
import { openCookieSettings, useCookieCardSpace } from '@/lib/cookie-card';
import { findSubject, getExam } from '@/lib/content';
import { useKruFonts } from '@/lib/fonts';
import { useKruMe } from '@/lib/kru-hooks';
import { clearFreeRoundProgress, freePlayerId, saveFreeProfile, saveFreeRoundProgress, savedFreeProfile, savedFreeRoundProgress } from '@/lib/free-player';
import { isNativeCompanionMode } from '@/lib/native-checkout';
import { captureRef } from '@/lib/ref';
import { useTrialDays, withDays } from '@/lib/trial-days';

/** "04:05:09" until the round ends. */
function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

type Stage = 'intro' | 'pre' | 'test' | 'result' | 'return';

/**
 * รอบฟรี (/free): the public free round. One permanent link or QR code, no sign-in: 10 questions a
 * day, intro → test → result. The whole set is graded on the server at the end and shows the right
 * answers but not the reasons: "อยากรู้เหตุผล? ลงทะเบียนใช้ฟรีเลย" leads to sign-up and the paid plans.
 */
export default function FreeRoundScreen() {
  // Same fonts as the kru app (Sarabun + Space Grotesk), so /free reads like the rest of BeeReady.
  useKruFonts();
  const [data, setData] = useState<FreeRoundResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [skew, setSkew] = useState(0);
  const [left, setLeft] = useState(0);
  const [stage, setStage] = useState<Stage>('intro');
  const [starting, setStarting] = useState(false);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [index, setIndex] = useState(0);
  const [startedAt, setStartedAt] = useState(0);
  // The Worker's start token: with it the play is ranked on the Worker's clock (a play without one is graded only).
  const [token, setToken] = useState<string | undefined>(undefined);
  const begin = () => {
    funnel('free_start');
    setStartedAt(Date.now());
    setToken(undefined);
    api.freeRoundStart().then((t) => setToken(t.token), () => undefined);
  };
  const [profile, setProfile] = useState<FreePlayerProfile>({});
  const [rank, setRank] = useState<FreeRankResponse | null>(null);
  const player = useMemo(() => (typeof window !== 'undefined' ? freePlayerId() : ''), []);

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
        // A refresh in the middle of a round: pick up where the player was (the answers were kept).
        const kept = savedFreeRoundProgress(d.current.round, d.current.questions.length);
        const profileKept = savedFreeProfile();
        if (kept && profileKept) {
          setAnswers(kept.answers);
          setIndex(kept.index);
          setStartedAt(kept.startedAt);
          setProfile(profileKept);
          api.freeRoundStart().then((t) => setToken(t.token), () => undefined);
          setStage((s) => (s === 'intro' ? 'test' : s));
        }
      })
      .catch(() => setFailed(true));
    // Played today already: a same-day return opens straight on the ranking.
    if (player)
      api.freeRank(player).then(
        (r) => {
          setRank(r);
          // Only from the intro: a rank answer arriving late must not throw out a player who already started.
          if (r.me) setStage((s) => (s === 'intro' ? 'return' : s));
        },
        () => undefined,
      );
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

  // Keep the round while it is played; drop it once it is sent.
  useEffect(() => {
    if (stage === 'test' && round) saveFreeRoundProgress({ round: round.round, answers, index, startedAt });
    else if (stage === 'result') clearFreeRoundProgress();
  }, [stage, answers, index, startedAt, round]);

  function start(r: FreeRound) {
    setStarting(false);
    setAnswers(r.questions.map(() => null));
    setIndex(0);
    const saved = savedFreeProfile();
    if (saved) {
      setProfile(saved);
      begin();
      setStage('test');
    } else setStage('pre');
  }
  // "เริ่มทำ" pressed before the round arrived: start as soon as it does.
  useEffect(() => {
    if (starting && round && stage === 'intro') start(round);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [starting, round]);

  return (
    <Screen testID="free-round-screen">
      <FxStyle />
      <View className="mx-auto w-full max-w-[1040px] flex-1">
        <FreeHeader />
        {failed ? (
          <ErrorState message="โหลดข้อสอบไม่สำเร็จ" onRetry={load} />
        ) : stage === 'intro' && !(starting && !round) ? (
          // Shown before the round loads, so the page has its text in the exported HTML: search
          // engines read that, and robots.txt keeps them away from /api.
          <Intro left={round ? left : null} onStart={() => (round ? start(round) : setStarting(true))} />
        ) : !round ? (
          <Loading />
        ) : stage === 'pre' ? (
          <Prescreen
            onDone={(p) => {
              saveFreeProfile(p);
              setProfile(p);
              begin();
              setStage('test');
            }}
          />
        ) : stage === 'test' ? (
          <Test
            round={round}
            index={index}
            answers={answers}
            onPick={(c) => setAnswers((a) => a.map((v, i) => (i === index ? c : v)))}
            onBack={() => setIndex((i) => Math.max(0, i - 1))}
            onNext={() => setIndex((i) => i + 1)}
            onSubmit={() => {
              funnel('free_done');
              setStage('result');
            }}
          />
        ) : stage === 'return' && rank?.me ? (
          <Result round={round} answers={rank.me.answers} rank={rank} returning left={left} />
        ) : (
          <Result round={round} answers={answers} play={{ player, durationMs: Date.now() - startedAt, profile, token }} left={left} />
        )}
        {!failed && (round || (stage === 'intro' && !starting)) && stage !== 'pre' && stage !== 'test' ? <><Byline className={stage === 'intro' ? 'pb-1' : 'pt-10'} />{Platform.OS === 'web' ? <CookieLink /> : null}</> : null}
      </View>
    </Screen>
  );
}

/** The way back to the cookie choice: at the end of the page. */
function CookieLink() {
  if (useCookieCardSpace() > 0) return null;
  return (
    <Pressable accessibilityRole="button" onPress={openCookieSettings} testID="free-cookie-link" className="min-h-[44px] items-center justify-center self-center px-4">
      <T className="text-sm underline" style={{ color: C.muted }}>ตั้งค่าคุกกี้</T>
    </Pressable>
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

function Intro({ left, onStart }: { left: number | null; onStart: () => void }) {
  // First visit: the cookie card is open at the bottom. The page keeps its button above the card.
  const card = useCookieCardSpace();
  const phone = useWindowDimensions().width < 700;
  const small = card > 0 && phone;
  return (
    <View className="flex-1 items-center" style={{ paddingBottom: card }} testID="free-round-intro">
      <View className="mt-auto items-center">
        <Fx kind="pop" delay={80} style={{ alignItems: 'center' }}>
          <Fx kind="float"><Bee size={small ? 80 : 140} /></Fx>
          <Twinkles spots={small ? [[-12, 4, 18], [74, 0, 16], [-16, 40, 14, '#7CCBF5']] : [[-8, 10, 22], [96, 0, 18], [104, 62, 24], [-14, 70, 16, '#7CCBF5']]} />
        </Fx>
        <Fx kind="rise" delay={260} style={{ alignItems: 'center' }}>
          <Tag className="mt-1.5 self-center">BeeReady to be a teacher</Tag>
          <T className="mt-3 text-center text-3xl font-bold md:text-3xl" style={{ color: C.cocoa }} accessibilityRole="header">
            ข้อสอบครู ฟรี 10 ข้อ!{'\n'}ลองทำเลย
          </T>
        </Fx>
        <Fx kind="rise" delay={380} style={{ alignItems: 'center' }}>
          <T className="mt-3 max-w-[560px] text-center text-base" style={{ color: C.cocoa }}>
            แนวข้อสอบครูผู้ช่วย ภาค ก พร้อมเฉลยตอนจบ{'\n'}ภาษาอังกฤษ คิดวิเคราะห์ ข้าราชการที่ดี
          </T>
        </Fx>
        <Fx kind="pop" delay={520}>
          <View style={{ backgroundColor: C.honeySoft, borderColor: C.cocoa }} className="mt-4 rounded-full border-[1.5px] px-5 py-2">
            <T className="font-bold" style={{ color: C.cocoa }}>💛 เก่งขึ้นวันละ 1%</T>
          </View>
        </Fx>
      </View>
      <View className={`${small ? 'mt-4' : 'mt-6'} w-full max-w-[520px] flex-row gap-2.5`}>
        {([[String(FREE_ROUND_QUESTIONS), 'ข้อ / วัน'], ['3', 'วิชา'], [`${KRU_CATALOG.passPct}%`, 'เกณฑ์ผ่าน']] as const).map(([big, small], i) => (
          <Fx key={big} kind="pop" delay={640 + i * 110} style={{ flex: 1 }}>
            <Tile big={big} small={small} />
          </Fx>
        ))}
      </View>
      {/* Phones: the button at the bottom, by the thumb. iPad and desktop: right under the content (L, 2026-12-24). */}
      <View className="mt-auto w-full max-w-[420px] items-center gap-3 pb-4 pt-6 md:mb-auto md:mt-0" style={small ? { paddingTop: 12, gap: 6, paddingBottom: 12 } : undefined}>
        <Fx kind="rise" delay={980} style={{ width: '100%' }}>
          <FreeButton label="เริ่มทำ" onPress={onStart} testID="free-round-start" className="w-full" shine />
        </Fx>
        <T className="text-sm" style={{ color: C.muted }} testID="free-round-countdown">⏱ ชุดใหม่เปิดใน {left === null ? '--:--:--' : countdown(left)}</T>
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
        <Fx key={index} kind="boom"><T className="text-xl font-bold" style={{ color: C.cocoa }} testID="free-round-count">ข้อ {index + 1} / {total}</T></Fx>
      </View>
      <View className="mt-2.5 h-2 overflow-hidden rounded-full" style={{ backgroundColor: '#E6D8B8' }} accessibilityRole="progressbar" accessibilityLabel="ความคืบหน้า" accessibilityValue={{ min: 0, max: total, now: index + 1 }}>
        <View className="h-full rounded-full" style={{ backgroundColor: C.cocoa, width: `${((index + 1) / total) * 100}%`, ...BAR_MOTION }} />
      </View>
      <Fx key={index} kind="slide" style={{ marginTop: 28, gap: 16 }}>
        {q.table ? <QuestionBody question={q} /> : <Prompt passage={q.passage} prompt={q.prompt} />}
        <View accessibilityRole="radiogroup">
          {q.choices.map((c, i) => (
            <ChoiceRow key={i} letter={CHOICE_LETTERS[i] ?? String(i + 1)} text={c} picked={picked === i} onPress={() => onPick(i)} testID={`free-choice-${i}`} />
          ))}
        </View>
      </Fx>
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

/** The progress bar springs to its new length (web). */
const BAR_MOTION = { transitionProperty: 'width', transitionDuration: '650ms', transitionTimingFunction: 'cubic-bezier(.34,1.56,.64,1)' } as object;

const plain = (s: string) => s.replace(/\*\*/g, '');

function Result({
  round,
  answers,
  play,
  rank: given,
  returning,
  left,
}: {
  round: FreeRound;
  answers: (number | null)[];
  /** A new play: counted in today's ranking. */
  play?: { player: string; durationMs: number; profile: FreePlayerProfile; token?: string };
  rank?: FreeRankResponse;
  /** Same-day return: the ranking first, then this result. */
  returning?: boolean;
  left: number;
}) {
  const signedIn = !!useKruMe({ redirect: false, requireProfile: false });
  const [graded, setGraded] = useState<FreeRoundGradeResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [promo, setPromo] = useState<PromoResponse | null>(null);
  const [prices, setPrices] = useState<BillingStatus['prices'] | null>(null);
  const trialDays = useTrialDays();
  const rawText = useMemo(() => SIGNUP_TEXTS[Math.floor(Math.random() * SIGNUP_TEXTS.length)]!, []);
  const text = { ...rawText, sub: withDays(rawText.sub, trialDays) };

  function grade() {
    setFailed(false);
    api.freeRoundGrade(round.round, answers, play).then(setGraded).catch(() => setFailed(true));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(grade, []);
  const rank = given ?? graded?.rank ?? null;
  useEffect(() => {
    api.promo(null).then(setPromo).catch(() => setPromo(null));
    if (!isNativeCompanionMode()) api.billingStatus().then((b) => setPrices(b.prices)).catch(() => setPrices(null));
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
  const need = Math.max(0, Math.ceil(results.length * 0.6) - right);
  const subjects = [...bySubject].map(([id, v]) => ({ name: (kruSubject(KRU_CATALOG, id) ?? findSubject(exam, id))?.shortTitle ?? id, ...v }));

  const ranking = rank ? (
    <View className={returning ? 'pt-1' : 'mt-9'} testID="free-rank-section">
      <RankHead resetIn={countdown(left)} />
      <Fx kind="card" delay={returning ? 150 : 700}>{rank.open ? <RankBoard rank={rank} /> : <RankLock rank={rank} />}</Fx>
    </View>
  ) : null;

  return (
    <View className="pb-10" testID={returning ? 'free-round-return' : 'free-round-done'}>
      {returning ? ranking : null}
      <View className={`flex-row items-center gap-2 ${returning ? 'mt-9' : 'pt-1'}`}>
        <Tag>{returning ? 'ผลของคุณวันนี้' : 'ผลการลอง'}</Tag>
        <T className="text-sm" style={{ color: C.muted }}>ชุดวันนี้ · {results.length} ข้อ</T>
      </View>

      <Fx kind="card" delay={returning ? 300 : 80}>
      {/* Score card option A (L, 2026-12-20: "A, apply more colour"): ring + one counting line, then a row per subject. */}
      <View style={{ backgroundColor: C.cocoa }} className="relative mt-4 gap-5 overflow-hidden rounded-[28px] p-5 md:gap-6 md:p-8" testID="free-score-card">
        <View pointerEvents="none" style={{ position: 'absolute', right: -60, top: -60, width: 200, height: 200, borderRadius: 100, backgroundColor: C.honey, opacity: 0.14 }} />
        <View pointerEvents="none" style={{ position: 'absolute', left: -50, bottom: -70, width: 170, height: 170, borderRadius: 85, backgroundColor: C.sky, opacity: 0.12 }} />
        {pct >= KRU_CATALOG.passPct ? <Burst /> : null}
        <View className="flex-row items-center gap-4 md:gap-6">
          <ScoreRing pct={pct} sparks={!returning} />
          <View className="flex-1 gap-1.5">
            <Tag>คะแนน</Tag>
            <T className="text-lg font-bold md:text-2xl" style={{ color: '#fff' }}>ถูก {right} จาก {results.length} ข้อ</T>
            <View className="self-start rounded-full px-3 py-1" style={{ backgroundColor: pct >= KRU_CATALOG.passPct ? '#3FA66B' : C.honeySoft }}>
              <T className="text-sm font-bold" style={{ color: pct >= KRU_CATALOG.passPct ? '#fff' : C.cocoa }}>{pct >= KRU_CATALOG.passPct ? `ผ่านเกณฑ์ ${KRU_CATALOG.passPct}% แล้ว` : `อีก ${need} ข้อก็ผ่าน ${KRU_CATALOG.passPct}%`}</T>
            </View>
          </View>
        </View>
        <View className="h-px" style={{ backgroundColor: '#ffffff26' }} />
        <View className="gap-3">
          {subjects.map((s, si) => {
            const low = s.right / s.total < KRU_CATALOG.passPct / 100;
            return (
              <View key={s.name} className="flex-row items-center gap-3">
                <View className="h-3 w-3 rounded-full" style={{ backgroundColor: SUBJECT_DOTS[si % SUBJECT_DOTS.length] }} />
                <T className="w-[104px] text-sm md:w-[128px] md:text-base" style={{ color: '#fff' }} numberOfLines={1}>{s.name}</T>
                <View className="h-2.5 flex-1 overflow-hidden rounded-full" style={{ backgroundColor: '#ffffff26' }}>
                  <SubjectFill k={s.right / s.total} delay={700 + si * 160} />
                </View>
                <View className="min-w-[44px] items-center rounded-full px-2 py-0.5" style={{ backgroundColor: low ? '#F2711C33' : '#3FA66B40' }}>
                  <T className="text-sm font-bold" style={{ color: low ? '#FFB27A' : '#8FE0AE' }}>{s.right}/{s.total}</T>
                </View>
              </View>
            );
          })}
          <View className="mt-1 flex-row flex-wrap gap-x-4 gap-y-1">
            <T className="text-xs" style={{ color: '#FFB27A' }}>● ควรฝึกเพิ่ม</T>
            <T className="text-xs" style={{ color: '#8FE0AE' }}>● ดีแล้ว</T>
          </View>
        </View>
      </View>
      </Fx>

      {returning ? null : ranking}

      <View className="mt-9"><Tag className="px-3 py-1">เฉลยคำตอบ</Tag></View>
      <View className="mt-3 border-t-[1.5px]" style={{ borderColor: C.cocoa }}>
        {round.questions.map((q, i) => {
          const r = results[i]!;
          const mine = answers[i];
          return (
            <View key={q.id} className="flex-row items-center gap-3 border-b px-1 py-3" style={{ borderColor: '#4A2C1C33', backgroundColor: r.correct ? 'transparent' : '#E5484D0D' }} testID={`free-answer-${i}`}>
              <T className="w-9 text-xl font-bold" style={{ color: C.cocoa }}>{String(i + 1).padStart(2, '0')}</T>
              <View className="flex-1">
                <T className="text-base" style={{ color: C.cocoa }} numberOfLines={2} {...mathText(plain(q.prompt), 'text-base', { color: C.cocoa })} />
                <T
                  className="text-xs"
                  style={{ color: C.muted }}
                  {...mathText(
                    `${!r.correct ? `คำตอบของคุณ: ${mine == null ? '—' : CHOICE_LETTERS[mine]} · ` : ''}คำตอบที่ถูก: ${CHOICE_LETTERS[r.answerIndex]}. ${q.choices[r.answerIndex]}`,
                    'text-xs',
                    { color: C.muted },
                  )}
                />
              </View>
              <T className="text-lg font-bold" style={{ color: r.correct ? C.ok : C.bad }} accessibilityLabel={r.correct ? 'ถูก' : 'ผิด'}>{r.correct ? '✓' : '✗'}</T>
            </View>
          );
        })}
      </View>

      <View className="mb-6 mt-6 md:mb-0">
        <LineAskBar text="ข้อนี้เฉลยไม่ตรงกับที่คิด" testID="free-line-bar" />
      </View>

      {signedIn ? (
        // A signed-in learner already has an account: no sign-up box and no plans, a way back instead.
        <SignupBox title="กลับไปเรียนต่อ" sub="ดูผลการฝึกและฝึกต่อได้ในบัญชีของคุณ" button="ไปหน้าหลัก" href="/kru" />
      ) : (
        <>
          <SignupBox title={text.title} sub={text.sub} button={text.button} />
          <Plans promo={promo} prices={prices} />
        </>
      )}
      <View className="mt-12">
        <LineAsk questions={['อยากฝึกต่อ เริ่มตรงไหน', 'ข้อนี้เฉลยไม่ตรงกับที่คิด', 'สมัครแล้วเข้าไม่ได้']} stacked testID="free-line-ask" />
      </View>
    </View>
  );
}

/** The sign-up bar: one white card (landing card style) with the bee and a honey button. */
function SignupBox({ title, sub, button, href = '/register' }: { title: string; sub: string; button: string; href?: '/register' | '/kru' }) {
  const narrow = useWindowDimensions().width < 700;
  return (
    <View style={{ borderColor: C.cocoa, boxShadow: `0 ${narrow ? 3 : 6}px 0 ${C.cocoa}` }} className="mt-7 gap-3 rounded-[28px] border-[1.5px] bg-white p-5 md:flex-row md:items-center md:gap-5 md:px-6" testID="free-round-signup-box">
      <View className="absolute right-4 top-[-34px] md:static md:-my-4"><Bee size={84} /></View>
      <View className="flex-1 gap-1 pr-16 md:pr-0">
        <T className="text-xl font-bold" style={{ color: C.cocoa }}>{title}</T>
        <T className="text-sm" style={{ color: '#6a5646' }}>{sub}</T>
      </View>
      <Link href={href} asChild>
        <FreeButton label={button} variant="honey" testID="free-round-signup" className="md:min-w-[160px]" />
      </Link>
    </View>
  );
}

/**
 * Plans (L's pick 2, fitted to the content column): the free trial as a centred block (bee,
 * heading, line; no button, L removed it), then the two paid passes as landing-page price cards side by side.
 */
function Plans({ promo, prices }: { promo: PromoResponse | null; prices: BillingStatus['prices'] | null }) {
  const narrow = useWindowDimensions().width < 700;
  const native = isNativeCompanionMode(); // Option A: no paid prices or buy buttons on iOS/Android
  const year = prices?.year ?? { list: DEFAULT_PRICING.yearList, price: DEFAULT_PRICING.year };
  const month = prices?.month ?? { list: DEFAULT_PRICING.month, price: DEFAULT_PRICING.month };
  const days = promo && promo.left > 0 ? promo.days : (promo?.trialDays ?? DEFAULT_PROMO.trialDays);
  const cards = [
    { key: 'year', name: 'รายปี', price: `฿${year.price}`, list: year.list > year.price ? `฿${year.list}` : null, per: `/ ${PASS_DAYS.year} วัน`, note: year.price < PASS_DAYS.year ? 'ไม่ถึงวันละบาท' : 'จ่ายครั้งเดียว', perks: ['ทุกอย่างในรายเดือน', 'แฟ้มสะสมงาน + สัมภาษณ์'], button: 'เลือกรายปี', best: true },
    { key: 'month', name: 'รายเดือน', price: `฿${month.price}`, list: null, per: `/ ${PASS_DAYS.month} วัน`, note: 'จ่ายครั้งเดียว ไม่ต่ออายุเอง', perks: ['ฝึกไม่จำกัด ทุกภาค', 'ไม่ต้องยกเลิก'], button: 'เริ่มด้วยรายเดือน', best: false },
  ];
  return (
    <View className="mt-12 gap-8" testID="free-round-plans">
      <View className="items-center gap-2">
        <Bee size={120} />
        {promo && promo.left > 0 ? (
          <View style={{ backgroundColor: C.cocoa }} className="rounded-full px-3.5 py-1">
            <T className="text-sm font-bold" style={{ color: C.honey }} testID="free-round-spots">เหลือสิทธิ์ {promo.left.toLocaleString('th-TH')} จาก {promo.spots.toLocaleString('th-TH')} ที่นั่งแรก</T>
          </View>
        ) : null}
        <T className="text-center text-2xl font-bold md:text-3xl" style={{ color: C.cocoa }}>ฝึกต่อได้ไม่จำกัด ฟรี {days} วันแรก</T>
        <T className="text-center" style={{ color: C.cocoa }}>สมัครวันนี้ รับสิทธิ์ใช้ครบทุกภาค ก ข ค ไม่ต้องใส่บัตร</T>
      </View>
      {native ? null : (
      <View className="gap-6 md:flex-row md:gap-5">
        {cards.map((p) => (
          <View
            key={p.key}
            testID={`free-plan-${p.key}`}
            style={{ borderColor: C.cocoa, backgroundColor: p.best ? '#FFD24D' : '#fff', boxShadow: `0 ${narrow ? 3 : 6}px 0 ${C.cocoa}` }}
            className="gap-3 rounded-[28px] border-[1.5px] p-6 md:flex-1"
          >
            {p.best ? (
              <View style={{ backgroundColor: C.cocoa }} className="absolute right-6 top-[-14px] rounded-full px-3.5 py-1">
                <T className="text-sm font-bold" style={{ color: '#FFD24D' }}>คุ้มสุด</T>
              </View>
            ) : null}
            <T className="text-xl font-bold" style={{ color: C.cocoa }}>{p.name}</T>
            <View className="flex-row flex-wrap items-baseline gap-x-2">
              <T className="text-3xl font-bold" style={{ color: C.cocoa, whiteSpace: 'nowrap' } as object}>{p.price}</T>
              {p.list ? <T className="line-through" style={{ color: C.cocoa, opacity: 0.6 }}>{p.list}</T> : null}
              <T className="text-sm" style={{ color: C.cocoa }}>{p.per}</T>
            </View>
            <T className="font-bold" style={{ color: C.cocoa }}>{p.note}</T>
            <View className="flex-1 gap-1">
              {p.perks.map((x) => <T key={x} className="text-sm" style={{ color: C.cocoa }}>✓  {x}</T>)}
            </View>
            <Link href="/register" asChild>
              <FreeButton label={p.button} variant={p.best ? 'solid' : 'ghost'} testID={`free-plan-${p.key}-button`} className="mt-1" />
            </Link>
          </View>
        ))}
      </View>
      )}
    </View>
  );
}

/** A subject's bar on the result card, growing from 0 once. */
function SubjectFill({ k, delay }: { k: number; delay: number }) {
  const g = useGrow(delay);
  return <Animated.View style={{ height: '100%', borderRadius: 999, width: g.interpolate({ inputRange: [0, 1], outputRange: ['0%', `${k * 100}%`] }), backgroundColor: k < 0.6 ? C.warn : '#3FA66B' }} />;
}

/** Each subject keeps its own dot colour from the art palette (sky, peach, lilac, leaf, blush). */
const SUBJECT_DOTS = [C.sky, '#FFC7A1', '#C9B6F2', '#8FE0AE', '#FF9FB2'];

/** The round score ring: honey arc (green once passed) on a soft track, the % counting up inside. */
function ScoreRing({ pct, sparks }: { pct: number; sparks: boolean }) {
  const col = pct >= 60 ? '#3FA66B' : C.honey;
  return (
    <View className="relative h-[104px] w-[104px] items-center justify-center rounded-full md:h-[140px] md:w-[140px]" style={{ backgroundImage: `conic-gradient(${col} 0 ${pct}%, #ffffff26 ${pct}% 100%)` } as object}>
      <View className="absolute inset-[10px] rounded-full md:inset-[12px]" style={{ backgroundColor: C.cocoa }} />
      <Score pct={pct} className="text-[28px] font-bold md:text-[40px]" testID="free-round-score" />
      {/* The sparkle burst plays once here, for finishing the set (it used to play on an answer pick and read as "correct"). */}
      {sparks ? <Sparks /> : null}
    </View>
  );
}

/** The score, counting up from 0 when the result shows. */
function Score({ pct, className, testID, origin = 'center' }: { pct: number; className: string; testID?: string; origin?: string }) {
  const v = useCountUp(pct);
  const done = v === pct && pct > 0;
  return (
    <Fx key={done ? 'done' : 'counting'} kind={done ? 'boom' : 'rise'} delay={0} style={{ transformOrigin: origin }}>
      <T className={className} style={{ color: C.honey }} testID={testID}>
        {v}%
      </T>
    </Fx>
  );
}
