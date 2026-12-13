import { KRU_CATALOG, SUGGESTED_MINUTES_PER_QUESTION, kruPart, kruSet, kruSubject, parseMinutes, timerPlan } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, Switch, TextInput, View } from 'react-native';

import { BackLink, KruPage, TrialGate } from '@/components/kru/page';
import { Button, ErrorState, T } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { errorMessage, kruApi, trialEnded } from '@/lib/kru-api';
import { useKruMe } from '@/lib/kru-hooks';

/**
 * Practice intro: what the set covers, the learner's affirmation (sticky note), and the T3 timer row
 * (switch, "จับเวลา", typed minutes). A full set shows its fixed time, locked.
 */
export default function SetIntro() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const set = kruSet(KRU_CATALOG, id ?? '');
  const me = useKruMe();
  const plan = set ? timerPlan(set) : null;
  const [timerOn, setTimerOn] = useState(true);
  const [minutesText, setMinutesText] = useState(plan?.mode === 'adjustable' ? String(plan.suggestedMinutes) : '');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  // One start at a time on this screen: Start and Restart never overlap, so a normal start's answer
  // can't clear the restart target that a restart sent meanwhile.
  const inFlight = useRef(false);

  if (!set || !plan) return <KruPage><ErrorState message="ไม่พบชุดฝึกนี้" /></KruPage>;
  const part = kruPart(KRU_CATALOG, set.partId)!;
  const subject = set.subjectId ? kruSubject(KRU_CATALOG, set.subjectId) : undefined;
  const topics = (subject ? subject.topics : part.subjects.flatMap((s) => s.topics)).filter((t) => set.kind === 'full' || set.topicIds.includes(t.id));
  const minutes = parseMinutes(minutesText);
  const notebook = me?.profile?.notebook;

  const start = async (restart = false) => {
    // Restart drops a try: only once the page knows whose account it shows, and only that one's.
    const owner = me?.user.id;
    if (restart && !owner) return;
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(restart ? 'restart' : 'start');
    setError(null);
    try {
      // An unfinished try of this set comes back as `resumed` and continues where it stopped.
      // "เริ่มใหม่" then drops exactly that try (a newer one, from another tab, is kept).
      // The try to drop is found once: a retry after a lost answer sends the same one again, never
      // a newer try that another tab may have started or resumed meanwhile.
      // If the lookup itself got no answer, what it found (or made) is unknown: the retry opens the
      // try it finds instead of dropping it, since it may be a newer one in use in another tab.
      // Kept for this tab in sessionStorage, so a reload or a new visit to this screen still knows it.
      const key = `${owner ?? ''}.${set.id}`;
      const before = readRestart(key);
      const pendingRestart = restart ? before : { target: null, unsure: false };
      let open;
      if (restart && pendingRestart.target) open = await kruApi.startSet(set.id, { timerOn, minutes, discardId: pendingRestart.target }, owner);
      else {
        const unsure = pendingRestart.unsure;
        if (restart) writeRestart(key, { target: null, unsure: true });
        try {
          open = await kruApi.startSet(set.id, { timerOn, minutes }, restart ? owner : undefined);
        } catch (e) {
          // Refused before anything was written (4xx, e.g. too many requests): nothing new is
          // unknown, so the next restart may drop what it finds, as before.
          if (restart && e instanceof ApiError && e.status >= 400 && e.status < 500) writeRestart(key, unsure ? { target: null, unsure } : null);
          throw e;
        }
        if (restart) writeRestart(key, null);
        if (restart && open.resumed && !unsure) {
          writeRestart(key, { target: open.attemptId, unsure: false });
          open = await kruApi.startSet(set.id, { timerOn, minutes, discardId: open.attemptId }, owner);
        }
      }
      // Also after a normal start: whatever a lost restart left unsure is settled by what opened now,
      // but only if no restart recorded a target since this start read it.
      if (restart || sameRestart(readRestart(key), before)) writeRestart(key, null);
      router.push(`/kru/attempt?id=${open.attemptId}`);
    } catch (e) {
      setError(e);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  if (trialEnded(error)) return <KruPage><TrialGate /></KruPage>;

  return (
    <KruPage testID="kru-set-intro">
      <BackLink href={`/kru/part?id=${set.partId}`} label={`กลับ ${part.title}`} />
      <View className="flex-row flex-wrap gap-8">
        <View className="min-w-[300px] flex-[2] gap-4">
          <T className="text-sm text-ink-500">
            {part.title} · {set.kind === 'full' ? 'สอบชุดเต็ม' : subject?.title}
          </T>
          <T className="text-4xl font-bold">{set.title}</T>
          <T className="text-ink-700">
            {set.kind === 'full'
              ? `เหมือนสอบจริงทั้งชุด ทั้ง ${part.subjects.map((s) => s.shortTitle).join(', ')} เวลาเดินตามจริงและหยุดไม่ได้ ผ่านเมื่อได้ ${KRU_CATALOG.passPct}% ขึ้นไป`
              : 'ชุดฝึกสั้น ๆ ทำให้ครบทั้งชุดก่อน แล้วค่อยดูเฉลยทีเดียวตอนจบ'}
          </T>
          <View className="gap-1">
            {set.kind === 'full' ? (
              <>
                <T>คะแนนเต็ม {part.fullMarks} คะแนน</T>
                <T>วิชา {part.subjects.map((s) => `${s.shortTitle} ${s.fullMarks}`).join(' · ')}</T>
                <T>เกณฑ์ผ่าน {KRU_CATALOG.passPct}% ของทั้งภาค</T>
                <T>จำนวนข้อ {set.questionCount} ข้อ (ชุดตัวอย่าง)</T>
              </>
            ) : (
              <>
                <T>จำนวนข้อ {set.questionCount} ข้อ</T>
                <T>หัวข้อ {topics.map((t) => t.title).join(' · ')}</T>
              </>
            )}
            <T>เฉลย ดูได้หลังส่งคำตอบครบทั้งชุด</T>
          </View>

          <View testID="timer-row" className="flex-row flex-wrap items-center gap-3 rounded-2xl border border-ink-300 p-4">
            {plan.mode === 'locked' ? (
              <>
                <T className="font-bold">เวลาทำข้อสอบ</T>
                <T className="text-2xl font-bold">{plan.minutes} นาที</T>
                <T className="text-sm text-ink-500">เวลาเท่าสอบจริง ปรับไม่ได้{plan.confirmed ? '' : ' · ตัวเลขสมมติ ใส่ตามประกาศสอบจริง'}</T>
              </>
            ) : (
              <>
                <Switch value={timerOn} onValueChange={setTimerOn} accessibilityLabel="จับเวลา" testID="timer-switch" />
                <T className="font-bold">จับเวลา</T>
                <TextInput
                  testID="timer-minutes"
                  value={minutesText}
                  onChangeText={setMinutesText}
                  editable={timerOn}
                  keyboardType="number-pad"
                  className={`w-20 rounded-xl border px-3 py-2 text-center font-thai ${minutes === null && timerOn ? 'border-bad-500' : 'border-ink-300'} ${timerOn ? '' : 'opacity-40'}`}
                />
                <T>นาที</T>
                <T className="text-sm text-ink-500">
                  แนะนำ {plan.suggestedMinutes} นาที ({SUGGESTED_MINUTES_PER_QUESTION} นาทีต่อข้อ)
                </T>
                {minutesText !== String(plan.suggestedMinutes) ? (
                  <Pressable accessibilityRole="button" onPress={() => setMinutesText(String(plan.suggestedMinutes))}>
                    <T className="text-sm underline">ใช้เวลาแนะนำ</T>
                  </Pressable>
                ) : null}
              </>
            )}
          </View>
          {error ? <T className="text-bad-500" testID="set-error">{errorMessage(error, 'เริ่มไม่สำเร็จ ลองอีกครั้ง')}</T> : null}
          <View className="flex-row flex-wrap gap-2">
            <Button label="เริ่มทำ" onPress={() => start(false)} busy={busy === 'start'} disabled={busy !== null || (timerOn && plan.mode === 'adjustable' && minutes === null)} testID="set-start" />
            <Button variant="ghost" label="เริ่มใหม่ (ทิ้งชุดที่ทำค้าง)" onPress={() => start(true)} busy={busy === 'restart'} disabled={busy !== null || !me?.user.id} />
          </View>
          <T className="text-xs text-ink-500">ถ้ามีชุดนี้ที่ทำค้างไว้ "เริ่มทำ" จะพาไปทำต่อจากเดิม</T>
        </View>
        <View testID="sticky-note" className="min-w-[240px] flex-1 gap-2 self-start rounded-xl bg-honey-100 p-5">
          <T className="text-sm text-ink-500">คำกำลังใจของ{me?.profile?.nickname ?? 'คุณ'}</T>
          <T className="text-xl font-bold">{notebook?.affirmation || 'ทุกข้อที่ฝึกวันนี้ คือคะแนนในวันสอบ'}</T>
          {notebook?.goal ? <T className="text-sm">เป้าหมาย: {notebook.goal}</T> : null}
        </View>
      </View>
    </KruPage>
  );
}

/** A restart in progress on this tab: the try it is dropping, or that its lookup got no answer. */
type PendingRestart = { target: string | null; unsure: boolean };
const restartKey = (key: string) => `bee.kru-restart.${key}`;
/** Same, in memory, for when sessionStorage is blocked (kept while this tab's page lives). */
const restartsHere = new Map<string, PendingRestart>();

function readRestart(key: string): PendingRestart {
  const here = restartsHere.get(key);
  if (here) return here;
  try {
    const v = JSON.parse(sessionStorage.getItem(restartKey(key)) ?? 'null') as Partial<PendingRestart> | null;
    return { target: typeof v?.target === 'string' ? v.target : null, unsure: v?.unsure === true };
  } catch {
    return { target: null, unsure: false };
  }
}

function sameRestart(a: PendingRestart, b: PendingRestart): boolean {
  return a.target === b.target && a.unsure === b.unsure;
}

function writeRestart(key: string, v: PendingRestart | null) {
  if (v) restartsHere.set(key, v);
  else restartsHere.delete(key);
  try {
    if (v) sessionStorage.setItem(restartKey(key), JSON.stringify(v));
    else sessionStorage.removeItem(restartKey(key));
  } catch {
    // storage blocked: the copy in memory still covers this page
  }
}
