import { funnel } from '@/lib/funnel';
import { MAX_SET_MINUTES, type KruPartId, SUGGESTED_MINUTES_PER_QUESTION, kruMajor, kruPart, kruSet, kruSubject, parseMinutes, timerPlan } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import { Button, Highlight, Loading, Pill, TimerRow, ErrorState, StickyNote, Text, TextLink } from '@/components/bee';

import { BackLink, KruPage, TrialGate } from '@/components/kru/page';
import { SetPrintRow } from '@/components/kru/print-row';
import { ApiError } from '@/lib/api';
import { errorMessage, kruApi, paidOnly, trialEnded } from '@/lib/kru-api';
import { holdStarted } from '@/lib/kru-handoff';
import { useKruCatalog, useKruMe, useKruOwnedData } from '@/lib/kru-hooks';
import { accountGone, clearKruUnsaved, kruWritesBlocked, onAccountDeleted } from '@/lib/store';

/**
 * Practice intro: what the set covers, the learner's affirmation (sticky note), and the T3 timer row
 * (switch, "จับเวลา", typed minutes). A full set shows its fixed time, locked.
 */
export default function SetIntro() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { catalog, source: catalogSource, loading: catalogLoading, loaded: catalogLoaded } = useKruCatalog();
  const set = kruSet(catalog, id ?? '');
  const me = useKruMe();
  const plan = set ? timerPlan(set) : null;
  // "ต่อชุดเดิม" only when this set has an unfinished try (L, 2026-12-21): a learner with no try
  // sees one start button. The part's history says which sets are open.
  const history = useKruOwnedData((o) => kruApi.history((set?.partId ?? 'a') as KruPartId, o), [set?.partId], { toast: false });
  const hasOpen = !!history.data?.inProgress.some((r) => r.setId === set?.id);
  const [timerOn, setTimerOn] = useState(true);
  const [minutesText, setMinutesText] = useState(plan?.mode === 'adjustable' ? String(plan.suggestedMinutes) : '');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (plan?.mode === 'adjustable' && !minutesText) {
      setMinutesText(String(plan.suggestedMinutes));
    }
  }, [plan?.mode, plan?.mode === 'adjustable' ? plan.suggestedMinutes : 0]); // eslint-disable-line react-hooks/exhaustive-deps
  // One start at a time on this screen: Start and Restart never overlap, so a normal start's answer
  // can't clear the restart target that a restart sent meanwhile.
  const inFlight = useRef(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  if (!set && (catalogLoading || !catalogLoaded)) return <KruPage><Loading /></KruPage>;
  if (!set || !plan) return <KruPage><BackLink href="/kru" label="กลับหน้าแรก" /><ErrorState message="ไม่พบชุดฝึกนี้" /></KruPage>;
  const part = kruPart(catalog, set.partId)!;
  const subject = set.subjectId ? kruSubject(catalog, set.subjectId) : undefined;
  const major = set.majorId ? kruMajor(set.majorId) : undefined;
  const topics = (subject ? subject.topics : part.subjects.flatMap((s) => s.topics)).filter((t) => set.kind === 'full' || set.topicIds.includes(t.id));
  const minutes = parseMinutes(minutesText);
  const notebook = me?.profile?.notebook;
  // Continuing an unfinished try keeps that try's own time, so the typed minutes do not matter to it.
  const continueOff = busy !== null || !me?.user.id;
  const startOff = busy !== null || !me?.user.id || (timerOn && plan.mode === 'adjustable' && minutes === null);

  const start = async (restart = false) => {
    // Restart drops a try: only once the page knows whose account it shows, and only that one's.
    const owner = me?.user.id;
    if (!owner) return;
    funnel('set_start');
    // The same timer check for both buttons: no request with minutes the page shows as invalid.
    if (timerOn && plan?.mode === 'adjustable' && minutes === null && (restart || !hasOpen)) return;
    if (inFlight.current) return;
    // A restart must remember on this tab which try it drops (sessionStorage), so a reload after a
    // lost answer never drops the wrong one. Where that can't be kept, it is not offered.
    if (restart && !restartStorable()) {
      setError(RESTART_BLOCKED);
      return;
    }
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
      // When the start request that gave `open` left and its answer came (for the attempt screen).
      let sentAt = Date.now();
      let receivedAt = sentAt;
      const startSet = async (body: Parameters<typeof kruApi.startSet>[1], who?: string) => {
        sentAt = Date.now();
        const r = await kruApi.startSet(set.id, body, who);
        receivedAt = Date.now();
        return r;
      };
      // The try a restart dropped: its device copy of answers goes too (no open page is left to).
      let dropped: string | null = null;
      // The record this restart wrote for its own discard: only it may clear that record afterwards.
      let mine: ReturnType<typeof readRestart> | null = null;
      if (restart && pendingRestart.target) {
        open = await startSet({ timerOn, minutes, discardId: pendingRestart.target }, owner);
        dropped = pendingRestart.target;
      }
      else {
        const unsure = pendingRestart.unsure;
        // This restart's own mark: a newer restart (also from a later visit to this screen) writes
        // its own, and this lookup's late answer then changes nothing and drops nothing.
        const op = restart ? newOp() : undefined;
        const current = () => readRestart(key).op === op;
        // The "unsure" mark must be stored before the lookup: without it, a lost answer would let
        // the next restart drop what it finds, which may be a newer try from another tab.
        if (restart && !writeRestart(key, { target: null, unsure: true, op })) {
          restartsHere.delete(key);
          throw RESTART_BLOCKED;
        }
        try {
          open = await startSet({ timerOn, minutes }, owner);
        } catch (e) {
          // Refused before anything was written (4xx, e.g. too many requests): nothing new is
          // unknown, so the next restart may drop what it finds, as before.
          if (restart && current() && e instanceof ApiError && e.status >= 400 && e.status < 500) writeRestart(key, unsure ? { target: null, unsure } : null);
          throw e;
        }
        // Superseded by a newer restart while the lookup was on its way: that one decides.
        if (restart && !current()) return;
        // The learner left this screen meanwhile: nothing is dropped on a stale answer (another tab
        // may have resumed that try). The lookup's mark is settled, as for a refused request.
        if (restart && !here.current) {
          writeRestart(key, unsure ? { target: null, unsure } : null);
          return;
        }
        if (restart) writeRestart(key, null);
        if (restart && open.resumed && !unsure) {
          // The discard goes only once its target is stored: a retry after a lost answer (also
          // after a reload) must name this try, never drop a newer one it finds instead.
          if (!writeRestart(key, { target: open.attemptId, unsure: false })) {
            restartsHere.delete(key);
            throw RESTART_BLOCKED;
          }
          const target = open.attemptId;
          mine = readRestart(key);
          open = await startSet({ timerOn, minutes, discardId: target }, owner);
          dropped = target;
        }
      }
      // Also after a normal start: whatever a lost restart left unsure is settled by what opened now,
      // but only if no restart recorded a target since this start read it.
      if (owner && dropped && dropped !== open.attemptId) clearKruUnsaved(owner, dropped);
      // A normal start keeps a record that names a try to drop (a lost restart answer): that
      // retry must still name it. It settles only what was merely unsure.
      // A restart that dropped a known try clears the record only while it is still the one that
      // restart started from: a newer restart's record (unsure, or another target) is not its to clear.
      const knownRestart = restart && !!pendingRestart.target;
      if (mine) {
        if (sameRestart(readRestart(key), mine)) writeRestart(key, null);
      } else if (knownRestart ? sameRestart(readRestart(key), before) : restart || (!before.target && sameRestart(readRestart(key), before))) writeRestart(key, null);
      // Only while the learner is still on this screen (they may have gone Back meanwhile).
      if (here.current) {
        holdStarted(open, owner ?? null, sentAt, receivedAt);
        router.push(`/kru/attempt?id=${open.attemptId}`);
      }
    } catch (e) {
      setError(e);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  if (trialEnded(error)) return <KruPage><TrialGate /></KruPage>;
  // ภาค ข is for paid plans only: the gate shows before the learner tries to start.
  if (paidOnly(error) || (set.partId === 'b' && me && me.trial.state !== 'paid')) return <KruPage><BackLink href="/kru/part?id=b" label="กลับ" /><TrialGate paidPart /></KruPage>;

  return (
    <KruPage testID="kru-set-intro">
      <BackLink href={`/kru/part?id=${set.partId}`} label={`กลับ ${part.title}`} />
      {/* Phones: a plain column. A wrapped row of flex-1 columns left a tall empty band above the
          sticky note in the iOS app and let the timer card cover it (L, 2026-12-21). */}
      <View className="gap-8 sm:flex-row sm:flex-wrap sm:items-stretch sm:gap-10">
        <View className="gap-4 sm:min-w-[300px] sm:flex-[1.4]">
          <View className="flex-row flex-wrap items-center gap-2">
            <Highlight size="small">
              {part.title} · {set.kind === 'full' ? 'สอบชุดเต็ม' : subject?.title}
            </Highlight>
            {major ? <Pill tone="cream">{major.shortTitle}</Pill> : null}
          </View>
          <Text variant="h1">{set.title}</Text>
          <Text>
            {set.kind === 'full'
              ? `เหมือนสอบจริงทั้งชุด ทั้ง ${part.subjects.map((s) => s.shortTitle).join(', ')} เวลาเดินตามจริงและหยุดไม่ได้ ผ่านเมื่อได้ ${catalog.passPct}% ขึ้นไป`
              : 'ชุดฝึกสั้น ๆ ทำให้ครบทั้งชุดก่อน แล้วค่อยดูเฉลยทีเดียวตอนจบ'}
          </Text>
          <View className="mt-2 border-t border-cocoa-900">
            {(set.kind === 'full'
              ? [
                  ['คะแนนเต็ม', `${part.fullMarks} คะแนน`],
                  ['วิชา', part.subjects.map((s) => `${s.shortTitle} ${s.fullMarks}`).join(' · ')],
                  ['เกณฑ์ผ่าน', `${catalog.passPct}% ของทั้งภาค`],
                  ['จำนวนข้อ', `${set.questionCount} ข้อ${catalogSource === 'r2' ? '' : ' (ชุดตัวอย่าง)'}`],
                  ['เฉลย', 'ดูได้หลังส่งคำตอบครบทั้งชุด'],
                ]
              : [
                  ['จำนวนข้อ', `${set.questionCount} ข้อ`],
                  ['หัวข้อ', topics.length > 0 ? topics.map((t) => t.title).join(' · ') : (subject?.title ?? part.title)],
                  ['เฉลย', 'ดูได้หลังส่งคำตอบครบทั้งชุด'],
                ]
            ).map(([k, v]) => (
              <View key={k} className="flex-row gap-4 border-b border-cocoa-900 py-3.5">
                <Text weight="medium" className="w-28">
                  {k}
                </Text>
                <Text className="flex-1">{v}</Text>
              </View>
            ))}
          </View>
        </View>
        <View className="items-center justify-center px-4 pb-4 pt-14 sm:min-w-[260px] sm:flex-1 sm:py-16 md:px-10">
          <StickyNote testID="sticky-note" size="lg" sticker={set.kind === 'full' ? 'bee-flex' : 'bee-hold-pencil'}>
            <Text variant="h4">คำกำลังใจของ{me?.profile?.nickname ?? 'คุณ'}</Text>
            <Text variant="h2" weight="bold">
              {notebook?.affirmation || 'ทุกข้อที่ฝึกวันนี้ คือคะแนนในวันสอบ'}
            </Text>
            {notebook?.goal ? <Text variant="h4">เป้าหมาย: {notebook.goal}</Text> : null}
          </StickyNote>
        </View>
      </View>

      <TimerRow
        mode={plan.mode}
        on={timerOn}
        onToggle={setTimerOn}
        minutes={plan.mode === 'locked' ? String(plan.minutes) : minutesText}
        onMinutes={setMinutesText}
        invalid={minutes === null}
        lockedNote={plan.mode === 'locked' ? 'เวลาเท่าสอบจริง ปรับไม่ได้' : undefined}
        hint={
          plan.mode === 'adjustable' && timerOn && minutes === null ? (
            <Text variant="small" weight="medium" tone="danger" testID="timer-error" accessibilityRole="alert">
              ใส่เวลา 1 ถึง 300 นาที
            </Text>
          ) : plan.mode === 'adjustable' ? (
            <View className="flex-row flex-wrap items-center gap-2">
              <Text variant="caption" tone="muted">
                แนะนำ {plan.suggestedMinutes} นาที ({SUGGESTED_MINUTES_PER_QUESTION} นาทีต่อข้อ)
              </Text>
              {timerOn && minutes === null ? (
                <View className="w-full">
                  <Text variant="caption" tone="danger" testID="set-minutes-error">
                    ใส่จำนวนนาทีเป็นเลขเต็ม 1 ถึง {MAX_SET_MINUTES}
                  </Text>
                </View>
              ) : null}
              {minutesText !== String(plan.suggestedMinutes) ? <TextLink size="caption" label="ใช้เวลาแนะนำ" onPress={() => setMinutesText(String(plan.suggestedMinutes))} /> : null}
            </View>
          ) : undefined
        }
        action={
          hasOpen ? (
            <View className="flex-row flex-wrap items-center gap-3">
              <Button variant="outline" label="ต่อชุดเดิม" onPress={() => start(false)} busy={busy === 'start'} disabled={continueOff} testID="set-start" />
              <Button label="เริ่มชุดใหม่" onPress={() => start(true)} busy={busy === 'restart'} disabled={startOff} testID="set-restart" />
            </View>
          ) : (
            // Nothing to continue: a plain start opens a new try (the server still resumes one if
            // another device opened it meanwhile, so nothing is ever dropped from here).
            <Button label="เริ่มชุดใหม่" onPress={() => start(false)} busy={busy === 'start'} disabled={startOff || history.loading} testID="set-start" />
          )
        }
      />
      {error ? (
        <Text tone="danger" testID="set-error">
          {error === RESTART_BLOCKED
            ? 'เบราว์เซอร์นี้ปิดการเก็บข้อมูลชั่วคราวไว้ จึงเริ่มใหม่ไม่ได้ ทำชุดที่ค้างไว้ต่อได้ หรือเปิดการเก็บข้อมูลแล้วลองอีกครั้ง'
            : errorMessage(error, 'เริ่มไม่สำเร็จ ลองอีกครั้ง')}
        </Text>
      ) : null}
      {hasOpen ? (
        <Text variant="caption" tone="muted">
          มีชุดนี้ที่ทำค้างไว้ "ต่อชุดเดิม" ใช้เวลาเดิมของชุดนั้น ส่วน "เริ่มชุดใหม่" จะทิ้งชุดนั้นแล้วเริ่มใหม่ตามเวลาที่ตั้งไว้
        </Text>
      ) : null}
      {me ? <SetPrintRow setId={set.id} owner={me.user.id} paid={me.trial.state === 'paid'} /> : null}
    </KruPage>
  );
}

/** A restart in progress on this tab: the try it is dropping, or that its lookup got no answer. */
type PendingRestart = { target: string | null; unsure: boolean; op?: string };
/** A mark for one restart's lookup (see start). */
const newOp = () => `${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}`;
const restartKey = (key: string) => `bee.kru-restart.${key}`;
/** Same, in memory, for when sessionStorage is blocked (kept while this tab's page lives). */
const restartsHere = new Map<string, PendingRestart>();
/** The learner a record belongs to (its key is `${learnerId}.${setId}`). */
const ownerOf = (key: string) => key.slice(0, key.lastIndexOf('.'));
// A deleted learner's records go with their other device data (this tab's memory; the store
// clears sessionStorage), and none is written for them afterwards (see writeRestart).
onAccountDeleted(() => {
  for (const key of [...restartsHere.keys()]) {
    if (accountGone(ownerOf(key))) {
      restartsHere.delete(key);
      try {
        sessionStorage.removeItem(restartKey(key));
      } catch {
        // storage blocked: nothing kept there
      }
    }
  }
});

/** Shown when a restart can't be remembered on this tab (see restartStorable). */
const RESTART_BLOCKED = Symbol('restart-blocked');

/** sessionStorage takes a write here (blocked storage or a full quota refuses it). */
function restartStorable(): boolean {
  // The phone app has no sessionStorage (it threw, so "เริ่มชุดใหม่" always failed on iOS) and no
  // tabs or reloads: this screen's memory copy is enough there.
  if (Platform.OS !== 'web') return true;
  try {
    const k = 'bee.kru-restart.probe';
    sessionStorage.setItem(k, '1');
    sessionStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}

function readRestart(key: string): PendingRestart {
  const here = restartsHere.get(key);
  if (here) return here;
  try {
    const v = JSON.parse(sessionStorage.getItem(restartKey(key)) ?? 'null') as Partial<PendingRestart> | null;
    return { target: typeof v?.target === 'string' ? v.target : null, unsure: v?.unsure === true, op: typeof v?.op === 'string' ? v.op : undefined };
  } catch {
    return { target: null, unsure: false };
  }
}

function sameRestart(a: PendingRestart, b: PendingRestart): boolean {
  return a.target === b.target && a.unsure === b.unsure && a.op === b.op;
}

/** Records a pending restart; false when sessionStorage refused it (only this page's memory has it). */
function writeRestart(key: string, v: PendingRestart | null): boolean {
  // A late answer for a learner deleted meanwhile must not write their record back.
  if (v && kruWritesBlocked(ownerOf(key))) return false;
  if (v) restartsHere.set(key, v);
  else restartsHere.delete(key);
  try {
    if (v) sessionStorage.setItem(restartKey(key), JSON.stringify(v));
    else sessionStorage.removeItem(restartKey(key));
    return true;
  } catch {
    // storage blocked: the copy in memory still covers this page (and is all the app needs)
    return Platform.OS !== 'web';
  }
}
