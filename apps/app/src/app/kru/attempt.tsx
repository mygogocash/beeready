import {
  CELEBRATION_MS,
  KRU_CATALOG,
  type KruAttemptState,
  type KruOpenAttemptResponse,
  type KruResultResponse,
  PASS_BADGE_TEXT,
  attemptPct,
  formatClock,
  kruPart,
  remainingSeconds,
} from '@beeready/shared';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { ChoiceList, NumberedQuestion } from '@/components/kru/choices';
import { BackLink, KruPage, TrialGate } from '@/components/kru/page';
import { QuestionBody } from '@/components/question';
import { Button, ErrorState, Loading, Sheet, T } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { errorMessage, kruApi, loadErrorMessage, trialEnded } from '@/lib/kru-api';
import { refreshKruMe, useKruData, useKruMe, useKruMeFailed } from '@/lib/kru-hooks';
import { clearKruUnsaved, readKruUnsaved, writeKruUnsaved } from '@/lib/store';

/** One attempt: the test while open, then the celebration (on a pass) and the results. */
export default function AttemptPage() {
  const { id, view } = useLocalSearchParams<{ id: string; view?: string }>();
  const attempt = useKruData(() => kruApi.attempt(id ?? ''), [id], { toast: false });
  const [result, setResult] = useState<KruResultResponse | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  const me = useKruMe();
  const meFailed = useKruMeFailed();
  // The learner the test page runs for. Once shown, the test stays mounted when the account fails
  // to refresh (a remount would reuse this page's number and restart its save count). Another
  // learner signing in loads the attempt again first, which gives a new page number.
  const [learner, setLearner] = useState<string | null>(null);
  const staleData = useRef<unknown>(null);
  const meId = me?.user.id ?? null;
  useEffect(() => {
    if (!meId || meId === learner) return;
    if (learner) {
      staleData.current = attempt.data;
      attempt.reload();
    }
    setLearner(meId);
  }, [meId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (attempt.loading) return <KruPage><Loading /></KruPage>;
  if (!attempt.data && trialEnded(attempt.error)) return <KruPage><TrialGate /></KruPage>;
  if (!attempt.data) return <KruPage><ErrorState message={loadErrorMessage(attempt.error, 'ไม่พบชุดนี้')} onRetry={attempt.reload} /></KruPage>;
  const shown = result ?? (attempt.data.status === 'finished' ? attempt.data : null);
  if (shown) {
    return (
      <>
        <Results result={shown} openAll={view === 'review'} />
        {celebrate && shown.celebration ? <Celebration result={shown} onDone={() => setCelebrate(false)} /> : null}
      </>
    );
  }
  // The test keeps its unsaved answers on this device per learner, so it waits for the learner.
  if (!learner || (staleData.current !== null && attempt.data === staleData.current)) {
    if (!meFailed || learner) return <KruPage><Loading /></KruPage>;
    return <KruPage><ErrorState message="โหลดข้อมูลบัญชีไม่สำเร็จ ลองอีกครั้ง" onRetry={() => void refreshKruMe().catch(() => undefined)} /></KruPage>;
  }
  return (
    <TestPage
      key={learner}
      userId={learner}
      open={attempt.data as KruOpenAttemptResponse}
      onFinished={(r) => {
        setResult(r);
        setCelebrate(!!r.celebration);
      }}
    />
  );
}

/**
 * Answers this device gave on an earlier page that the server never confirmed, e.g. the last save
 * was still on its way when the learner reopened the test. Dropped once a later page (maybe on
 * another device) has saved: the server's state is newer then.
 */
function restoreUnsaved(userId: string | null, open: KruOpenAttemptResponse): KruAttemptState | null {
  if (!userId) return null;
  const kept = readKruUnsaved(userId, open.attemptId);
  if (!kept) return null;
  // Newer than what the server holds when no page after it saved anything (pages opened but never
  // used, e.g. a reopen whose answer was lost, don't count). A copy from this page or a later one
  // belongs to another tab and stays.
  if (kept.epoch >= open.pageEpoch) return null;
  if (kept.epoch < open.savedEpoch) {
    clearKruUnsaved(userId, open.attemptId, { epoch: kept.epoch, seq: Infinity });
    return null;
  }
  return kept.state as KruAttemptState;
}

function TestPage({ userId, open, onFinished }: { userId: string | null; open: KruOpenAttemptResponse; onFinished: (r: KruResultResponse) => void }) {
  const [restored] = useState(() => restoreUnsaved(userId, open));
  const [state, setState] = useState<KruAttemptState>(restored ?? open.state ?? { answers: {}, flagged: [], current: 0 });
  const [now, setNow] = useState(Date.now());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = useRef<ReturnType<typeof setTimeout> | null>(null);
  const submitted = useRef(false);
  // Autosave, one request at a time: the newest unsaved state waits while a save is in flight and
  // goes next, so an older save can never land after a newer one. A failed save keeps the state
  // unsaved, says so, and tries again (and when the connection comes back).
  const pending = useRef<{ state: KruAttemptState; seq: number } | null>(null);
  const inFlight = useRef(false);
  // Saves are numbered within this page (open.pageEpoch, given by the server when it opened the
  // attempt): a page opened later elsewhere wins, whatever the device clocks say.
  const seq = useRef(0);
  const [takenOver, setTakenOver] = useState(false);
  // The trial ended while the test was open: no more saves or sends, and the device copy stays.
  const [trialOver, setTrialOver] = useState(false);
  // Set at once (state updates later): once the trial ended, nothing more is sent from this page.
  const ended = useRef(false);
  const endTrial = () => {
    ended.current = true;
    if (save.current) clearTimeout(save.current);
    setTrialOver(true);
  };
  const [unsaved, setUnsaved] = useState(false);
  const [timeUp, setTimeUp] = useState(false);
  const alive = useRef(true);
  // final: one last send after the page closed (no retries then, see below).
  const flush = useCallback(async (final = false) => {
    if ((!alive.current && !final) || ended.current || inFlight.current || !pending.current || submitted.current) return;
    const snapshot = pending.current;
    pending.current = null;
    inFlight.current = true;
    try {
      await kruApi.saveState(open.attemptId, snapshot.state, open.pageEpoch, snapshot.seq);
      inFlight.current = false;
      if (userId) clearKruUnsaved(userId, open.attemptId, { epoch: open.pageEpoch, seq: snapshot.seq });
      if (pending.current) void flush(!alive.current);
      else if (alive.current) setUnsaved(false);
    } catch (e) {
      inFlight.current = false;
      if (trialEnded(e)) {
        ended.current = true;
        if (save.current) clearTimeout(save.current);
        if (alive.current) setTrialOver(true);
        return;
      }
      // Time is up: answers changed after it are not counted, and a late submit scores the last
      // saved ones. Say so; nothing more can be saved. (Already sent: nothing to save either.)
      if (e instanceof ApiError && e.status === 409) {
        if (e.code === 'time_up') setTimeUp(true);
        // A later page took over: keep the copy. The next open restores it unless a later page has
        // saved (restoreUnsaved compares with the server's savedEpoch), since the page that took
        // over may never have received its answer or saved anything.
        if (e.code === 'stale_page') {
          setTakenOver(true);
          return;
        }
        // Another account signed in on this browser: the copy stays for this learner's return.
        // Time up: a submit may still use these answers (and clears the copy once it went through).
        if (e.code === 'account_changed' || e.code === 'time_up') return;
        // Refused for good otherwise: drop only this page's copy (a page opened since on this
        // device may have written its own).
        if (userId) clearKruUnsaved(userId, open.attemptId, { epoch: open.pageEpoch, seq: Infinity });
        return;
      }
      // Left the page: no retry of this snapshot, but newer answers given before leaving still go
      // once (their higher seq keeps them in order; a page opened since makes the server refuse it).
      if (!alive.current) {
        if (pending.current) void flush(true);
        return;
      }
      pending.current = pending.current ?? snapshot;
      setUnsaved(true);
      if (save.current) clearTimeout(save.current);
      save.current = setTimeout(() => void flush(), 5000);
    }
  }, [open.attemptId, open.pageEpoch, userId]);
  useEffect(() => {
    const retry = () => void flush();
    window.addEventListener?.('online', retry);
    return () => window.removeEventListener?.('online', retry);
  }, [flush]);
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    alive.current = true;
    // Answers restored from the page before: save them now, as this page's first change.
    if (restored) {
      seq.current += 1;
      pending.current = { state: restored, seq: seq.current };
      if (userId) writeKruUnsaved(userId, open.attemptId, { epoch: open.pageEpoch, seq: seq.current, state: restored });
      void flushRef.current();
    }
    return () => {
      // Leaving the test page sends the latest answers once (also the ones the 800 ms autosave was
      // still waiting on), right away or after the save in flight, and stops every retry: a late
      // retry could overwrite answers given since in a resumed attempt.
      alive.current = false;
      if (save.current) clearTimeout(save.current);
      save.current = null;
      void flushRef.current(true);
    };
  }, []);
  const q = open.questions[state.current]!;
  const answered = open.questions.filter((x) => state.answers[x.id] !== undefined && state.answers[x.id] !== null).length;
  const left = open.deadline === null ? null : remainingSeconds(open.deadline, now);

  const update = (next: KruAttemptState) => {
    setState(next);
    // Strictly increasing, so two changes in the same millisecond keep their order.
    seq.current += 1;
    pending.current = { state: next, seq: seq.current };
    // Also kept on this device until the server confirms it, for a reopen that beats the last save.
    if (userId) writeKruUnsaved(userId, open.attemptId, { epoch: open.pageEpoch, seq: seq.current, state: next });
    if (save.current) clearTimeout(save.current);
    save.current = setTimeout(() => void flush(), 800);
  };

  const submit = useCallback(async () => {
    // Another page runs this attempt now: its answers are the ones that count, not this page's.
    if (submitted.current || takenOver || ended.current) return;
    submitted.current = true;
    setBusy(true);
    setError('');
    try {
      if (save.current) clearTimeout(save.current);
      const r = await kruApi.submit(
        open.attemptId,
        open.questions.map((x) => ({ questionId: x.id, choice: state.answers[x.id] ?? null })),
        open.pageEpoch,
      );
      if (userId) clearKruUnsaved(userId, open.attemptId);
      onFinished(r);
    } catch (e) {
      submitted.current = false;
      if (trialEnded(e)) {
        endTrial();
        return;
      }
      if (e instanceof ApiError && e.code === 'stale_page') {
        setTakenOver(true);
        return;
      }
      setError(errorMessage(e, 'ส่งคำตอบไม่สำเร็จ ตรวจการเชื่อมต่อแล้วลองอีกครั้ง'));
      // The send cancelled the pending autosave: save the latest answers again in the meantime.
      if (pending.current) {
        setUnsaved(true);
        void flush();
      }
    } finally {
      setBusy(false);
    }
  }, [open, state.answers, onFinished, flush, takenOver, trialOver, userId]);

  useEffect(() => {
    if (open.deadline === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open.deadline]);
  useEffect(() => {
    if (left === 0) void submit(); // time is up: send what was answered
  }, [left, submit]);

  const go = (i: number) => update({ ...state, current: Math.max(0, Math.min(open.questions.length - 1, i)) });
  const flagged = state.flagged.includes(q.id);

  if (trialOver) return <KruPage><TrialGate /></KruPage>;
  return (
    <KruPage testID="kru-test">
      <View className="flex-row flex-wrap gap-8">
        <View className="min-w-[300px] flex-[2] gap-4">
          <T className="text-sm text-ink-500">
            ข้อ {state.current + 1} จาก {open.questions.length}
          </T>
          <QuestionBody question={q} testID="test-question" />
          <ChoiceList question={q} choice={state.answers[q.id]} onChoose={(c) => update({ ...state, answers: { ...state.answers, [q.id]: c } })} />
          <Button label="ส่งคำตอบ" onPress={() => setConfirm(true)} className="self-start" testID="test-submit" />
          {error ? <T className="text-bad-500">{error}</T> : null}
          {timeUp ? (
            <T testID="test-time-up" className="text-sm text-bad-500">
              หมดเวลาแล้ว ระบบจะนับเฉพาะคำตอบที่บันทึกไว้ก่อนหมดเวลา คำตอบที่ยังไม่ได้บันทึก (รวมถึงที่ตอบก่อนหมดเวลาแต่เน็ตหลุด) และคำตอบที่เปลี่ยนหลังหมดเวลาอาจไม่ถูกนับ กดส่งคำตอบได้เลย
            </T>
          ) : null}
          {takenOver ? (
            <View testID="test-taken-over" className="flex-row flex-wrap items-center gap-2">
              <T className="text-sm text-bad-500">{errorMessage(new ApiError(409, 'stale_page'))}</T>
              <Button variant="ghost" label="โหลดหน้าใหม่" onPress={() => window.location.reload()} />
            </View>
          ) : null}
          {unsaved && !timeUp && !takenOver ? (
            <View testID="test-unsaved" className="flex-row flex-wrap items-center gap-2">
              <T className="text-sm text-bad-500">ยังบันทึกคำตอบล่าสุดไม่ได้ (ตรวจอินเทอร์เน็ต) คำตอบยังอยู่ในหน้านี้</T>
              <Button variant="ghost" label="ลองบันทึกอีกครั้ง" onPress={() => void flush()} />
            </View>
          ) : null}
          <View className="flex-row justify-end gap-2">
            <Button variant="ghost" label="ย้อนกลับ" onPress={() => go(state.current - 1)} disabled={state.current === 0} />
            <Button variant="ghost" label="ถัดไป" onPress={() => go(state.current + 1)} disabled={state.current === open.questions.length - 1} testID="test-next" />
          </View>
        </View>
        <View testID="test-panel" className="min-w-[260px] flex-1 gap-4 self-start rounded-3xl bg-ink-100 p-5">
          <T className="font-bold">{open.set.title}</T>
          <T className="text-sm">{open.questions.length} ข้อ</T>
          {left !== null ? (
            <View>
              <T className="text-4xl font-bold" testID="test-timer">
                {formatClock(left)}
              </T>
              <T className="text-sm text-ink-500">เหลือเวลา</T>
            </View>
          ) : (
            <T className="text-sm text-ink-500">ไม่จับเวลา</T>
          )}
          <View className="h-1 overflow-hidden rounded-full bg-white">
            <View style={{ width: `${Math.round((answered / open.questions.length) * 100)}%` }} className="h-full bg-navy-900" />
          </View>
          <View className="flex-row flex-wrap gap-2" testID="test-grid">
            {open.questions.map((x, i) => {
              const isAnswered = state.answers[x.id] !== undefined && state.answers[x.id] !== null;
              const isFlagged = state.flagged.includes(x.id);
              return (
                <Pressable
                  key={x.id}
                  accessibilityRole="button"
                  accessibilityLabel={`ข้อ ${i + 1}${isAnswered ? ' ตอบแล้ว' : ''}${isFlagged ? ' ทำเครื่องหมาย' : ''}`}
                  onPress={() => go(i)}
                  className={`h-9 w-9 items-center justify-center rounded-lg bg-white ${i === state.current ? 'border-2 border-navy-900' : ''}`}
                >
                  <T className={isAnswered ? 'font-bold' : 'text-ink-500'}>{i + 1}</T>
                  {isFlagged ? <View className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-ok-500" /> : null}
                </Pressable>
              );
            })}
          </View>
          <T className="text-xs text-ink-500">ตัวบาง ยังไม่ตอบ · ตัวหนา ตอบแล้ว · จุดเขียว ทำเครื่องหมาย</T>
          <Pressable
            accessibilityRole="button"
            onPress={() => update({ ...state, flagged: flagged ? state.flagged.filter((f) => f !== q.id) : [...state.flagged, q.id] })}
            testID="test-flag"
          >
            <T className="underline">{flagged ? 'เอาเครื่องหมายออก' : 'ทำเครื่องหมายข้อนี้'}</T>
          </Pressable>
        </View>
      </View>
      <Sheet visible={confirm} onClose={() => setConfirm(false)} kind="dialog" label="ส่งคำตอบ">
        <View className="gap-4">
          <T className="text-xl font-bold">ส่งคำตอบทั้งชุด?</T>
          <T>
            ตอบแล้ว {answered} จาก {open.questions.length} ข้อ{answered < open.questions.length ? ' ข้อที่ยังไม่ตอบจะนับว่าผิด' : ''}
          </T>
          <View className="flex-row justify-end gap-2">
            <Button variant="ghost" label="กลับไปทำต่อ" onPress={() => setConfirm(false)} />
            <Button label="ส่งคำตอบ" busy={busy} onPress={() => (setConfirm(false), void submit())} testID="test-confirm" />
          </View>
        </View>
      </Sheet>
    </KruPage>
  );
}

/** The ~3 s pass celebration (3 coins and confetti in the final art). Tap to skip. */
function Celebration({ result, onDone }: { result: KruResultResponse; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, CELEBRATION_MS);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="แตะเพื่อข้าม" onPress={onDone} testID="celebration" className="absolute inset-0 items-center justify-center gap-4 bg-black/60">
      <T className="text-6xl">🪙🪙🪙</T>
      <T className="text-3xl font-bold text-white">ยินดีด้วย! ผ่านชุดนี้แล้ว</T>
      <View className="flex-row flex-wrap justify-center gap-2">
        {result.celebration!.badges.map((b) => (
          <T key={b} className="rounded-full bg-white px-3 py-1 font-bold">
            {PASS_BADGE_TEXT[b]}
          </T>
        ))}
      </View>
      <T className="text-white">{result.celebration!.pct}% · แตะเพื่อข้าม</T>
    </Pressable>
  );
}

function Results({ result, openAll }: { result: KruResultResponse; openAll: boolean }) {
  const [all, setAll] = useState(openAll);
  const part = kruPart(KRU_CATALOG, result.set.partId)!;
  const a = result.attempt;
  // The attempt's score: a full set weights subjects by their marks (not correct / total).
  const pct = attemptPct(a);
  const wrong = result.review.filter((r) => !r.correct);
  const list = all ? result.review : wrong;
  return (
    <KruPage testID="kru-results">
      <BackLink href={`/kru/part?id=${part.id}`} />
      <View className="flex-row items-center gap-2">
        <T className="rounded bg-honey-200 px-2 text-sm font-bold">ผลการฝึก</T>
        <T className="text-sm text-ink-500">{result.set.title}</T>
      </View>
      <View testID="result-score" className="flex-row flex-wrap gap-8 rounded-[40px] bg-navy-900 p-8">
        <View className="min-w-[200px] flex-1 gap-2">
          <T className="self-start rounded bg-honey-300 px-2 text-sm font-bold">คะแนน</T>
          <T className="text-6xl font-bold text-honey-300" testID="result-pct">
            {pct}%
          </T>
          <T className="text-white">
            ถูก {a.correct} จาก {a.total} ข้อ · {result.passed ? 'ผ่าน' : 'ยังไม่ผ่าน'}เกณฑ์ {result.passPct}%
          </T>
          <T className="text-sm text-white/70">
            ใช้เวลา {formatClock(a.usedSec)}
            {a.limitSec ? ` จาก ${formatClock(a.limitSec)}` : ''}
          </T>
        </View>
        <View className="min-w-[260px] flex-[1.4] gap-3">
          <T className="self-start rounded bg-honey-300 px-2 text-sm font-bold">คะแนนรายหัวข้อ</T>
          {result.byTopic.map((t) => (
            <View key={t.topicId} className="gap-1">
              <View className="flex-row justify-between">
                <T className="text-white">{t.title}</T>
                <T className="text-white">
                  {t.correct}/{t.total}
                </T>
              </View>
              <View className="h-2 overflow-hidden rounded-full bg-white/20">
                <View style={{ width: `${t.pct}%` }} className={`h-full ${t.pct < result.passPct ? 'bg-honey-300' : 'bg-white'}`} />
                <View style={{ left: `${result.passPct}%` }} className="absolute bottom-0 top-0 w-0.5 bg-honey-300" />
              </View>
            </View>
          ))}
          <T className="text-xs text-white/70">เกณฑ์ผ่าน {result.passPct}% · สีเหลือง = ควรฝึกเพิ่ม</T>
        </View>
      </View>
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <T className="text-2xl font-bold">{all ? `เฉลยทั้งหมด (${result.review.length} ข้อ)` : `เฉลยข้อที่ผิด (${wrong.length} ข้อ)`}</T>
        <Button variant="ghost" label={all ? 'ดูเฉพาะข้อที่ผิด' : 'ดูเฉลยทั้งหมด'} onPress={() => setAll((x) => !x)} testID="toggle-all" />
      </View>
      <View className="gap-3" testID="review-list">
        {list.map((r) => {
          const i = result.questions.findIndex((q) => q.id === r.questionId);
          return <NumberedQuestion key={r.questionId} n={i + 1} question={result.questions[i]!} choice={r.choice} review={r} />;
        })}
        {list.length === 0 ? <T className="text-ink-500">ถูกทุกข้อ เก่งมาก!</T> : null}
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Button label="ฝึกชุดนี้อีกครั้ง" onPress={() => router.push(`/kru/set?id=${result.set.id}`)} />
        <Link href={`/kru/part?id=${part.id}`} className="rounded-2xl border border-ink-300 px-5 py-3">
          <T>กลับหน้า {part.title}</T>
        </Link>
      </View>
    </KruPage>
  );
}
