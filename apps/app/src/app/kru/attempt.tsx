import {
  CELEBRATION_MS,
  KRU_CATALOG,
  type KruAttemptState,
  type KruOpenAttemptResponse,
  type KruSnapshotChanged,
  type KruSnapshotRef,
  type KruResultResponse,
  PASS_BADGE_TEXT,
  attemptPct,
  formatClock,
  kruPart,
  remainingSeconds,
} from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, View } from 'react-native';

import { PassBar, Button, Card, color, Flag, Highlight, Loading, Pop, Popup, ProgressLine, ErrorState, Text } from '@/components/bee';
import { ChoiceList, KruQuestionBody, NumberedQuestion } from '@/components/kru/choices';
import { BackLink, KruPage, TrialGate } from '@/components/kru/page';
import { ApiError } from '@/lib/api';
import { errorMessage, kruApi, loadErrorMessage, trialEnded } from '@/lib/kru-api';
import { kruMeReady, refreshKruMe, useKruData, useKruMe, useKruMeFailed } from '@/lib/kru-hooks';
import { type KruUnsaved, clearKruUnsaved, readKruUnsavedAll, writeKruUnsaved } from '@/lib/store';

/** One attempt: the test while open, then the celebration (on a pass) and the results. */
export default function AttemptPage() {
  const { id, view } = useLocalSearchParams<{ id: string; view?: string }>();
  // Loaded for the learner this tab shows at that moment, and refused by the server if the session
  // belongs to someone else by then: the test (and its device copy) is bound to that learner.
  const loaded = useKruData(
    async () => {
      // Waits for the learner, so the attempt is opened once, already for the right one.
      const owner = (await kruMeReady())?.user.id ?? null;
      return { data: await kruApi.openAttempt(id ?? '', owner ?? undefined), owner };
    },
    [id],
    { toast: false },
  );
  const attempt = { ...loaded, data: loaded.data?.data ?? null, owner: loaded.data?.owner ?? null };
  const [result, setResult] = useState<KruResultResponse | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  const me = useKruMe();
  const meFailed = useKruMeFailed();
  // The learner the test page runs for. Once shown, the test stays mounted when the account fails
  // to refresh (a remount would reuse this page's number and restart its save count). Another
  // learner signing in (or an attempt loaded before the learner was known) loads the attempt again
  // first, for that learner, which gives a new page number.
  const [learner, setLearner] = useState<string | null>(null);
  const meId = me?.user.id ?? null;
  useEffect(() => {
    if (meId && meId !== learner) setLearner(meId);
  }, [meId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (learner && !loaded.loading && loaded.data && loaded.data.owner !== learner) loaded.reload();
  }, [learner, loaded.loading, loaded.data]); // eslint-disable-line react-hooks/exhaustive-deps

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
  if (!learner || attempt.owner !== learner) {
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
  // Copies from this page or a later one belong to other tabs and stay.
  // A copy is newer than what the server holds only when no later page saved anything (pages opened
  // but never used, e.g. a reopen whose answer was lost, don't count), and, from the page that saved
  // last, only answers after its last confirmed save.
  const live = readKruUnsavedAll(userId, open.attemptId, open.pageEpoch).filter(
    (k) => !(k.epoch < open.savedEpoch || (k.epoch === open.savedEpoch && k.seq <= open.savedSeq)),
  );
  // Every copy of an earlier page is folded in here; this page keeps the result as its own copy.
  const drop = () => clearKruUnsaved(userId, open.attemptId, { belowEpoch: open.pageEpoch });
  if (!live.length) {
    drop();
    return null;
  }
  // Oldest page first, each one's own changes applied on top of the server's answers, so a newer
  // page wins where two changed the same question, and a change only an older page made (its copy
  // saved after the newer page restored from it) is not lost.
  let state: KruAttemptState | null = open.state;
  let used = false;
  for (const k of live) {
    const origin = originOf(k, open);
    if (origin === undefined) continue; // can't be merged (older build) over saved answers
    state = mergeSnapshot(origin, k.state as KruAttemptState, state);
    used = true;
  }
  drop();
  return used ? state : null;
}

/**
 * What a device copy's answers were changed from, to merge only its own changes: the server's state
 * when that is still (or became) the copy's base, a save the copy's page sent whose reply was lost
 * but which the server holds, or the base the copy started from. undefined: unknown (a copy from
 * an older build while the server holds saved answers), so the copy can't be merged.
 */
function originOf(k: KruUnsaved, open: KruOpenAttemptResponse): KruAttemptState | null | undefined {
  const at = (r: { epoch: number; seq: number } | undefined) => !!r && r.epoch === open.savedEpoch && r.seq === open.savedSeq;
  if (at(k.base)) return open.state;
  const sent = k.sent?.find((x) => at({ epoch: k.epoch, seq: x.seq }));
  if (sent) return sent.state as KruAttemptState;
  if (k.base) return (k.origin ?? null) as KruAttemptState | null;
  return open.savedEpoch === 0 && open.savedSeq === 0 ? null : undefined;
}

/**
 * This page's answers on top of a state another page saved after this one opened: a question this
 * page changed (from the state it started from) keeps this page's answer, every other one takes the
 * saved answer. Flags likewise; the question shown stays this page's.
 */
function mergeSnapshot(origin: KruAttemptState | null, mine: KruAttemptState, theirs: KruAttemptState | null): KruAttemptState {
  const from = origin ?? { answers: {}, flagged: [], current: 0 };
  const saved = theirs ?? { answers: {}, flagged: [], current: 0 };
  const answers: Record<string, number | null> = { ...saved.answers };
  for (const id of new Set([...Object.keys(from.answers), ...Object.keys(mine.answers)])) {
    const was = from.answers[id] ?? null;
    const now = mine.answers[id] ?? null;
    if (now !== was) answers[id] = now;
  }
  const flagged = new Set(saved.flagged);
  for (const id of new Set([...from.flagged, ...mine.flagged])) {
    const was = from.flagged.includes(id);
    const now = mine.flagged.includes(id);
    if (now !== was) (now ? flagged.add(id) : flagged.delete(id));
  }
  return { answers, flagged: [...flagged], current: mine.current };
}

function snapshotOf(e: unknown): KruSnapshotChanged | null {
  if (!(e instanceof ApiError) || e.code !== 'snapshot_changed') return null;
  const b = (e as ApiError & { body?: unknown }).body as KruSnapshotChanged | null;
  return b && Number.isInteger(b.epoch) && Number.isInteger(b.seq) ? b : null;
}

function TestPage({ userId, open, onFinished }: { userId: string | null; open: KruOpenAttemptResponse; onFinished: (r: KruResultResponse) => void }) {
  const [restored] = useState(() => restoreUnsaved(userId, open));
  const [state, setStateRaw] = useState<KruAttemptState>(restored ?? open.state ?? { answers: {}, flagged: [], current: 0 });
  // The latest state, for merging when another page's save is found (see mergeSnapshot).
  const stateRef = useRef(state);
  const setState = (next: KruAttemptState) => {
    stateRef.current = next;
    setStateRaw(next);
  };
  // The saved state this page's answers build on: what it opened with, or a newer one it merged.
  // A newer page takes over only from it, so answers the page before saved meanwhile are not lost.
  const base = useRef<KruSnapshotRef>({ epoch: open.savedEpoch, seq: open.savedSeq });
  const origin = useRef<KruAttemptState | null>(open.state);
  /** The device copy of this page's answers, with the saved state they build on (for restoreUnsaved). */
  // Saves sent since the base whose reply hasn't come (it may have been lost after the server took
  // it): kept with the copy, so a reopen can tell which of them the server holds (originOf).
  const sent = useRef<{ seq: number; state: KruAttemptState }[]>([]);
  const keep = (n: number, next: KruAttemptState) => {
    if (userId) writeKruUnsaved(userId, open.attemptId, { epoch: open.pageEpoch, seq: n, state: next, base: base.current, origin: origin.current, sent: sent.current });
  };
  const [merged, setMerged] = useState(false);
  // The attempt is gone (a restart in another tab dropped it): nothing more is saved from here.
  const [gone, setGone] = useState(false);
  // A submit found answers saved on another page and merged them: the learner sends again, also
  // when the time is up (no automatic send of answers they haven't seen).
  const holdAuto = useRef(false);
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
    sent.current = [...sent.current.filter((x) => x.seq !== snapshot.seq), snapshot].slice(-5);
    try {
      await kruApi.saveState(open.attemptId, snapshot.state, open.pageEpoch, snapshot.seq, base.current);
      inFlight.current = false;
      // The server's saved state is now this save: later answers (and their device copies) build
      // on it, so a change back to an earlier answer still counts as a change on reopen.
      base.current = { epoch: open.pageEpoch, seq: snapshot.seq };
      origin.current = snapshot.state;
      sent.current = sent.current.filter((x) => x.seq > snapshot.seq);
      // (pending may have been set again while the save was in flight: TypeScript can't see that.)
      const later = pending.current as { state: KruAttemptState; seq: number } | null;
      if (later) keep(later.seq, later.state);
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
      // The page before saved after this one opened: merge, then save the merged answers.
      const snap = snapshotOf(e);
      if (snap) {
        adopt(snap);
        if (alive.current || pending.current) void flush(!alive.current);
        return;
      }
      // Dropped ("เริ่มใหม่" in another tab or device): no retry, and the copy goes with it.
      if (e instanceof ApiError && e.status === 404) {
        ended.current = true;
        if (save.current) clearTimeout(save.current);
        if (userId) clearKruUnsaved(userId, open.attemptId);
        if (alive.current) setGone(true);
        return;
      }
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
  }, [open.attemptId, open.pageEpoch, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Takes another page's newer saved state as the base and queues this page's answers merged on it. */
  function adopt(snap: KruSnapshotChanged) {
    const next = mergeSnapshot(origin.current, stateRef.current, snap.state);
    origin.current = snap.state;
    base.current = { epoch: snap.epoch, seq: snap.seq };
    sent.current = []; // refused (the conflict): none of them is on the server
    seq.current += 1;
    pending.current = { state: next, seq: seq.current };
    keep(seq.current, next);
    // Kept even after the page closed: a later merge compares with it (see mergeSnapshot).
    stateRef.current = next;
    if (alive.current) {
      setState(next);
      setMerged(true);
    }
  }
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
      keep(seq.current, restored);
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
    // Sent already (a submit in flight): answers are fixed until it fails.
    if (submitted.current) return;
    setState(next);
    // Strictly increasing, so two changes in the same millisecond keep their order.
    seq.current += 1;
    pending.current = { state: next, seq: seq.current };
    // Also kept on this device until the server confirms it, for a reopen that beats the last save.
    keep(seq.current, next);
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
        base.current,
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
      if (e instanceof ApiError && e.status === 404) {
        ended.current = true;
        if (userId) clearKruUnsaved(userId, open.attemptId);
        setGone(true);
        return;
      }
      // Answers saved on another page after this one opened: merged in, shown, and sent only when
      // the learner presses ส่งคำตอบ again (they may want to look first).
      const snap = snapshotOf(e);
      if (snap) {
        holdAuto.current = true;
        adopt(snap);
        void flush();
        setError('มีคำตอบที่บันทึกจากอีกหน้าหลังจากเปิดหน้านี้ รวมเข้ามาแล้ว ตรวจแล้วกดส่งคำตอบอีกครั้ง');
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
    if (left === 0 && !holdAuto.current) void submit(); // time is up: send what was answered
  }, [left, submit]);

  const go = (i: number) => update({ ...state, current: Math.max(0, Math.min(open.questions.length - 1, i)) });
  const flagged = state.flagged.includes(q.id);

  if (trialOver) return <KruPage><TrialGate /></KruPage>;
  return (
    <KruPage testID="kru-test">
      <View className="flex-row flex-wrap items-start gap-10">
        <View className="min-w-full sm:min-w-[300px] flex-[2] gap-5">
          <View className="flex-row flex-wrap items-center gap-3">
            <Highlight size="small">{open.set.title}</Highlight>
            <Text variant="small" tone="muted">
              {open.questions.length} ข้อ
            </Text>
          </View>
          <Text variant="small" tone="muted">
            ข้อ {state.current + 1} / {open.questions.length}
          </Text>
          <KruQuestionBody question={q} testID="test-question" />
          {/* Fixed while the submit is on its way: a change then could no longer be sent. */}
          <ChoiceList question={q} choice={state.answers[q.id]} onChoose={busy ? undefined : (c) => update({ ...state, answers: { ...state.answers, [q.id]: c } })} />
          {error ? <Text tone="danger">{error}</Text> : null}
          {timeUp ? (
            <Text testID="test-time-up" variant="small" tone="danger">
              หมดเวลาแล้ว ระบบจะนับเฉพาะคำตอบที่บันทึกไว้ก่อนหมดเวลา คำตอบที่ยังไม่ได้บันทึก (รวมถึงที่ตอบก่อนหมดเวลาแต่เน็ตหลุด) และคำตอบที่เปลี่ยนหลังหมดเวลาอาจไม่ถูกนับ กดส่งคำตอบได้เลย
            </Text>
          ) : null}
          {gone ? (
            <View testID="test-gone" className="flex-row flex-wrap items-center gap-2">
              <Text variant="small" tone="danger">ชุดนี้ถูกเริ่มใหม่ในหน้าอื่นหรืออุปกรณ์อื่นแล้ว คำตอบในหน้านี้จะไม่ถูกบันทึก</Text>
              <Button variant="outline" size="sm" label="กลับไปที่ชุดนี้" onPress={() => router.replace(`/kru/set?id=${open.set.id}`)} />
            </View>
          ) : null}
          {takenOver ? (
            <View testID="test-taken-over" className="flex-row flex-wrap items-center gap-2">
              <Text variant="small" tone="danger">{errorMessage(new ApiError(409, 'stale_page'))}</Text>
              <Button variant="outline" size="sm" label="โหลดหน้าใหม่" onPress={() => window.location.reload()} />
            </View>
          ) : null}
          {merged && !error ? (
            <Text testID="test-merged" variant="small" tone="muted">
              รวมคำตอบที่บันทึกจากอีกหน้าเข้ามาแล้ว ข้อที่ตอบในหน้านี้ใช้คำตอบของหน้านี้
            </Text>
          ) : null}
          {unsaved && !timeUp && !takenOver && !gone ? (
            <View testID="test-unsaved" className="flex-row flex-wrap items-center gap-2">
              <Text variant="small" tone="warning">
                ยังบันทึกคำตอบล่าสุดไม่ได้ (ตรวจอินเทอร์เน็ต) คำตอบยังอยู่ในหน้านี้
              </Text>
              <Button variant="outline" size="sm" label="ลองบันทึกอีกครั้ง" onPress={() => void flush()} />
            </View>
          ) : null}
          <View className="mt-2 flex-row flex-wrap items-center justify-between gap-3">
            <Button label="ส่งคำตอบ" onPress={() => setConfirm(true)} testID="test-submit" />
            <View className="flex-row gap-2">
              <Button variant="outline" label="ย้อนกลับ" onPress={() => go(state.current - 1)} disabled={state.current === 0} />
              <Button variant="outline" label="ถัดไป" onPress={() => go(state.current + 1)} disabled={state.current === open.questions.length - 1} testID="test-next" />
            </View>
          </View>
        </View>
        <Card testID="test-panel" tone="cream" size="card" outline={false} className="min-w-full sm:min-w-[280px] flex-1 gap-4 lg:max-w-[360px]">
          {left !== null ? (
            <View>
              <Text variant="num" testID="test-timer">
                {formatClock(left)}
              </Text>
              <Text variant="small" tone="muted">
                เหลือเวลา
              </Text>
            </View>
          ) : (
            <Text variant="h4">ไม่จับเวลา</Text>
          )}
          <ProgressLine pct={Math.round((answered / open.questions.length) * 100)} />
          <Text variant="small">
            ตอบแล้ว {answered} / {open.questions.length}
          </Text>
          <View className="flex-row flex-wrap gap-1" testID="test-grid">
            {open.questions.map((x, i) => {
              const isAnswered = state.answers[x.id] !== undefined && state.answers[x.id] !== null;
              const isFlagged = state.flagged.includes(x.id);
              const current = i === state.current;
              return (
                <Pressable
                  key={x.id}
                  accessibilityRole="button"
                  accessibilityLabel={`ข้อ ${i + 1}${isAnswered ? ' ตอบแล้ว' : ''}${isFlagged ? ' ทำเครื่องหมาย' : ''}`}
                  accessibilityState={{ selected: current }}
                  onPress={() => go(i)}
                  className={`h-11 w-11 items-center justify-center rounded-[10px] ${current ? 'bg-white' : 'active:bg-white/60'}`}
                >
                  <Text variant="h4" weight={isAnswered ? 'bold' : 'regular'} tone={isAnswered ? 'ink' : 'muted'} className={current ? 'underline' : ''}>
                    {i + 1}
                  </Text>
                  {isFlagged ? <View style={{ backgroundColor: color.sky }} className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border border-cocoa-900" /> : null}
                </Pressable>
              );
            })}
          </View>
          <Text variant="caption" tone="muted">
            ตัวบาง ยังไม่ตอบ · ตัวหนา ตอบแล้ว · จุดฟ้า ทำเครื่องหมาย
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => update({ ...state, flagged: flagged ? state.flagged.filter((f) => f !== q.id) : [...state.flagged, q.id] })}
            testID="test-flag"
            className="min-h-[40px] flex-row items-center gap-2 self-start"
          >
            <Pop trigger={flagged}>
              <Flag size={18} color={flagged ? color.sky700 : color.ink} />
            </Pop>
            <Text variant="small" weight="medium" className="underline">
              {flagged ? 'เอาเครื่องหมายออก' : 'ทำเครื่องหมายข้อนี้'}
            </Text>
          </Pressable>
        </Card>
      </View>
      <Popup visible={confirm} onClose={() => setConfirm(false)} title="ส่งคำตอบทั้งชุด?">
        <Text>
          ตอบแล้ว {answered} จาก {open.questions.length} ข้อ{answered < open.questions.length ? ' ข้อที่ยังไม่ตอบจะนับว่าผิด' : ''}
        </Text>
        <View className="flex-row flex-wrap justify-end gap-2">
          <Button variant="outline" label="กลับไปทำต่อ" onPress={() => setConfirm(false)} />
          <Button label="ส่งคำตอบ" busy={busy} onPress={() => (setConfirm(false), void submit())} testID="test-confirm" />
        </View>
      </Popup>
    </KruPage>
  );
}

/** Confetti pieces of the celebration (art palette), placed once. */
const CONFETTI = Array.from({ length: 28 }, (_, i) => ({
  left: `${(i * 37) % 100}%` as const,
  top: `${(i * 53) % 70}%` as const,
  color: [color.honey, color.sky, '#FFC4D3', '#A9D18E', '#FFFFFF', '#D9CCF7'][i % 6]!,
  rotate: `${(i * 47) % 180}deg`,
  w: 8 + (i % 3) * 4,
}));

function Coin({ delay }: { delay: number }) {
  const y = useRef(new Animated.Value(-320)).current;
  useEffect(() => {
    let stopped = false;
    // Reduced motion: the coins are simply there, no slam.
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (stopped) return;
      if (reduce) y.setValue(0);
      else Animated.sequence([Animated.delay(delay), Animated.timing(y, { toValue: 0, duration: 420, easing: Easing.bounce, useNativeDriver: true })]).start();
    });
    return () => {
      stopped = true;
    };
  }, [delay, y]);
  return (
    <Animated.View style={{ transform: [{ translateY: y }], boxShadow: `0px 6px 0px ${color.cocoa}` }} className="h-20 w-20 items-center justify-center rounded-full border-2 border-cocoa-900 bg-hive-500 md:h-24 md:w-24">
      <View className="h-14 w-14 items-center justify-center rounded-full border-2 border-hive-700 md:h-16 md:w-16">
        <Text variant="h3" weight="bold">
          B
        </Text>
      </View>
    </Animated.View>
  );
}

/** The ~3 s pass celebration: 3 coins slam down and colour confetti, then the results. Tap to skip. */
function Celebration({ result, onDone }: { result: KruResultResponse; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, CELEBRATION_MS);
    // Escape skips it too (keyboard users).
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDone();
    };
    if (typeof window !== 'undefined') window.addEventListener?.('keydown', onKey);
    return () => {
      clearTimeout(t);
      if (typeof window !== 'undefined') window.removeEventListener?.('keydown', onKey);
    };
  }, [onDone]);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="แตะเพื่อข้าม" onPress={onDone} testID="celebration" style={{ backgroundColor: color.backdrop }} className="absolute inset-0 items-center justify-center gap-6 overflow-hidden p-6">
      {CONFETTI.map((c, i) => (
        <View key={i} pointerEvents="none" style={{ position: 'absolute', left: c.left, top: c.top, width: c.w, height: c.w * 1.6, backgroundColor: c.color, transform: [{ rotate: c.rotate }], borderRadius: 2 }} />
      ))}
      <View className="flex-row gap-4">
        <Coin delay={0} />
        <Coin delay={220} />
        <Coin delay={440} />
      </View>
      <Text variant="h2" tone="white" className="text-center">
        ยินดีด้วย! ผ่านชุดนี้แล้ว
      </Text>
      <View className="flex-row flex-wrap justify-center gap-2">
        {result.celebration!.badges.map((b) => (
          <Highlight key={b} size="small" tone="white">
            {PASS_BADGE_TEXT[b]}
          </Highlight>
        ))}
      </View>
      <Text tone="white">{result.celebration!.pct}% · แตะเพื่อข้าม</Text>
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
      <View className="flex-row flex-wrap items-center gap-3">
        <Highlight size="small">ผลการฝึก</Highlight>
        <Text variant="small" tone="muted">
          {result.set.title}
        </Text>
      </View>
      <View testID="result-score" className="flex-row flex-wrap gap-10 rounded-[32px] bg-cocoa-900 px-6 py-8 md:rounded-[45px] md:px-[60px] md:py-12">
        <View className="min-w-full sm:min-w-[220px] flex-1 gap-3">
          <Highlight size="small">คะแนน</Highlight>
          <Text variant="display" tone="honey" testID="result-pct">
            {pct}%
          </Text>
          <Text tone="white">
            ถูก {a.correct} จาก {a.total} ข้อ · {result.passed ? 'ผ่าน' : 'ยังไม่ผ่าน'}เกณฑ์ {result.passPct}%
          </Text>
          <Text variant="small" tone="white70">
            ใช้เวลา {formatClock(a.usedSec)}
            {a.limitSec ? ` จาก ${formatClock(a.limitSec)}` : ''}
          </Text>
        </View>
        <View className="min-w-full sm:min-w-[260px] flex-[1.4] gap-4">
          <Highlight size="small">คะแนนรายหัวข้อ</Highlight>
          {result.byTopic.map((t) => (
            <View key={t.topicId} className="gap-1.5">
              <View className="flex-row justify-between">
                <Text variant="small" tone="white">
                  {t.title}
                </Text>
                <Text variant="small" tone="white">
                  {t.correct}/{t.total}
                </Text>
              </View>
              <PassBar pct={t.pct} passPct={result.passPct} tone="dark" showLabel={false} />
            </View>
          ))}
          <Text variant="caption" tone="white70">
            เส้นฟ้า = เกณฑ์ผ่าน {result.passPct}% · แถบสีน้ำผึ้ง = ควรฝึกเพิ่ม
          </Text>
        </View>
      </View>
      <View className="mt-6 flex-row flex-wrap items-center justify-between gap-3">
        <Highlight size="h2">{all ? `เฉลยทั้งหมด (${result.review.length} ข้อ)` : `เฉลยข้อที่ผิด (${wrong.length} ข้อ)`}</Highlight>
        <Button variant="outline" label={all ? 'ดูเฉพาะข้อที่ผิด' : 'ดูเฉลยทั้งหมด'} onPress={() => setAll((x) => !x)} testID="toggle-all" />
      </View>
      <View className="gap-5" testID="review-list">
        {list.map((r) => {
          const i = result.questions.findIndex((q) => q.id === r.questionId);
          return <NumberedQuestion key={r.questionId} n={i + 1} question={result.questions[i]!} choice={r.choice} review={r} />;
        })}
        {list.length === 0 ? (
          <Card tone="white" size="card">
            <Text variant="h4">ถูกทุกข้อ เก่งมาก!</Text>
          </Card>
        ) : null}
      </View>
      <View className="flex-row flex-wrap gap-3">
        <Button label="ฝึกชุดนี้อีกครั้ง" onPress={() => router.push(`/kru/set?id=${result.set.id}`)} />
        <Button variant="outline" href={`/kru/part?id=${part.id}`} label={`กลับหน้า ${part.title}`} />
      </View>
    </KruPage>
  );
}
