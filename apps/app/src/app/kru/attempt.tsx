import { funnel } from '@/lib/funnel';
import {
  CELEBRATION_MS,
  EMPTY_ATTEMPT_STATE,
  type KruAttemptResponse,
  type KruAttemptState,
  type KruOpenAttemptResponse,
  type KruSnapshotChanged,
  type KruSnapshotRef,
  type KruResultResponse,
  PASS_BADGE_TEXT,
  attemptPct,
  formatClock,
  holdsNewer,
  type KruPartId,
  kruPart,
  lessonsOf,
  mergeAttemptStates,
  remainingSeconds,
  stampChanges,
} from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, useWindowDimensions, View, type ViewStyle } from 'react-native';

import { PassBar, Button, Card, color, Flag, Highlight, Loading, NoticePopup, Pop, Popup, ProgressLine, ErrorState, Sticker, type StickerName, Text, onDarkSurface } from '@/components/bee';
import { ChoiceList, KruQuestionBody, NumberedQuestion } from '@/components/kru/choices';
import { Icon } from '@/components/bee/icons';
import { BackLink, KruPage, TrialGate } from '@/components/kru/page';
import { ApiError } from '@/lib/api';
import { errorMessage, kruApi, loadErrorMessage, paidOnly, trialEnded } from '@/lib/kru-api';
import { takeStarted } from '@/lib/kru-handoff';
import { kruMeReady, refreshKruMe, useKruCatalog, useKruData, useKruMe, useKruMeFailed } from '@/lib/kru-hooks';
import { lessonForWeakest } from '@/lib/lesson-groups';
import { clearKruUnsaved, kruWritesBlocked, onKruWritesChange, readKruUnsavedAll, writeKruUnsaved } from '@/lib/store';

/** One attempt: the test while open, then the celebration (on a pass) and the results. */
export default function AttemptPage() {
  const { id, view } = useLocalSearchParams<{ id: string; view?: string }>();
  // Loaded for the learner this tab shows at that moment, and refused by the server if the session
  // belongs to someone else by then: the test (and its device copy) is bound to that learner.
  const loaded = useKruData(
    async () => {
      // Waits for the learner, so the attempt is opened once, already for the right one.
      const owner = (await kruMeReady())?.user.id ?? null;
      // Just started on the set screen: its answer is already this page's opening (no second request).
      const started = takeStarted(id ?? '', owner);
      if (started) return { data: started.open as KruAttemptResponse, owner, sentAt: started.sentAt, receivedAt: started.receivedAt };
      // When the request left: the Worker's clock reading (serverNow) was taken after it.
      const sentAt = Date.now();
      // No learner known (the account lookup failed): nothing is opened, since the opening would
      // advance this attempt's page number without a page to use it. It loads again once known.
      if (!owner) throw new Error('me_unavailable');
      const data = await kruApi.openAttempt(id ?? '', owner);
      return { data, owner, sentAt, receivedAt: Date.now() };
    },
    [id],
    { toast: false },
  );
  const attempt = { ...loaded, data: loaded.data?.data ?? null, owner: loaded.data?.owner ?? null, sentAt: loaded.data?.sentAt ?? Date.now(), receivedAt: loaded.data?.receivedAt ?? Date.now() };
  // A result shows only for the learner it was scored for (see below).
  const [result, setResult] = useState<{ r: KruResultResponse; owner: string } | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  const [timeUp, setTimeUp] = useState(false);
  useEffect(() => {
    setResult(null);
    setTimeUp(false);
    setCelebrate(false);
  }, [id]);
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

  useEffect(() => {
    if (learner && (loaded.error as Error | null)?.message === 'me_unavailable') loaded.reload();
  }, [learner, loaded.error]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFinished = useCallback(
    (r: KruResultResponse, byClock: boolean) => {
      if (!learner) return;
      setResult({ r, owner: learner });
      setTimeUp(byClock);
      setCelebrate(!!r.celebration);
    },
    [learner],
  );

  if (attempt.loading) return <KruPage><Loading /></KruPage>;
  if (!attempt.data && trialEnded(attempt.error)) return <KruPage><TrialGate /></KruPage>;
  if (!attempt.data && paidOnly(attempt.error)) return <KruPage><TrialGate paidPart /></KruPage>;
  if (!attempt.data) {
    // Another account signed in on this browser: learn which one first, then load for it.
    const retry = () =>
      attempt.error instanceof ApiError && attempt.error.code === 'account_changed'
        ? void refreshKruMe().then(attempt.reload, attempt.reload)
        : attempt.reload();
    return <KruPage><BackLink href="/kru" label="กลับหน้าแรก" /><ErrorState message={loadErrorMessage(attempt.error, 'ไม่พบชุดนี้')} onRetry={retry} /></KruPage>;
  }
  // Scores and answers are private: shown only while the learner they belong to is signed in here
  // (signed out, or another learner, and they are gone, also after going Back to this screen).
  const mine = (owner: string | null) => !!meId && owner === meId;
  const shown = result && mine(result.owner) ? result.r : attempt.data.status === 'finished' && mine(attempt.owner) ? attempt.data : null;
  if (!shown && (result || attempt.data.status === 'finished')) return <KruPage><Loading /></KruPage>;
  if (shown) {
    return (
      <>
        <Results result={shown} openAll={view === 'review'} timeUp={timeUp && !celebrate} onTimeUpSeen={() => setTimeUp(false)} />
        {celebrate && shown.celebration ? <Celebration result={shown} onDone={() => setCelebrate(false)} /> : null}
      </>
    );
  }
  // Signed out here (the account did not just fail to refresh): the previous learner's unfinished
  // test and answers are not shown, also after going Back to this screen.
  if (learner && !meId && !meFailed) return <KruPage><Loading /></KruPage>;
  // The test keeps its unsaved answers on this device per learner, so it waits for the learner.
  if (!learner || attempt.owner !== learner) {
    if (!meFailed || learner) return <KruPage><Loading /></KruPage>;
    return <KruPage><ErrorState message="โหลดข้อมูลบัญชีไม่สำเร็จ ลองอีกครั้ง" onRetry={() => void refreshKruMe().catch(() => undefined)} /></KruPage>;
  }
  const openAttempt = attempt.data as KruOpenAttemptResponse;
  return (
    <TestPage
      key={`${learner}:${openAttempt.attemptId}:${openAttempt.pageEpoch}`}
      userId={learner}
      open={openAttempt}
      sentAt={attempt.sentAt}
      receivedAt={attempt.receivedAt}
      onFinished={handleFinished}
    />
  );
}

/**
 * Answers this device gave on earlier pages that the server may not hold, e.g. the last save was
 * still on its way when the learner reopened the test. Every copy is merged with the server's state
 * by the later change per question (mergeAttemptStates), so a copy can't undo a newer answer.
 * Read only, and the copies are never removed on recovery: an older tab may still be open and
 * write a later version of its copy at any moment, and localStorage has no locking across tabs, so
 * a read-then-remove could lose it. Merging a copy again is harmless (every change carries its
 * time); all copies go when the attempt is submitted or finished.
 */
function restoreUnsaved(userId: string | null, open: KruOpenAttemptResponse): KruAttemptState | null {
  if (!userId) return null;
  // Copies from this page or a later one belong to other tabs and stay.
  const sources = readKruUnsavedAll(userId, open.attemptId, open.pageEpoch);
  let state: KruAttemptState | null = open.state;
  for (const k of sources) state = mergeAttemptStates(k.state as KruAttemptState, state);
  if (!state) return null;
  // The question shown: from the newest copy made on top of what the server holds now (it moved on
  // after that save), else the server's. An older copy kept from before can't move it back.
  const onTop = [...sources].reverse().find((k) => k.base?.epoch === open.savedEpoch && k.base?.seq === open.savedSeq);
  const saved = open.state ?? EMPTY_ATTEMPT_STATE;
  const current = onTop ? (onTop.state as KruAttemptState).current : saved.current;
  state = { ...state, current };
  const changed = holdsNewer(state, open.state) || current !== saved.current;
  return changed ? state : null;
}

function snapshotOf(e: unknown): KruSnapshotChanged | null {
  if (!(e instanceof ApiError) || e.code !== 'snapshot_changed') return null;
  const b = (e as ApiError & { body?: unknown }).body as KruSnapshotChanged | null;
  return b && Number.isInteger(b.epoch) && Number.isInteger(b.seq) ? b : null;
}

const CELL_GAP = 4;

function TestPage({ userId, open, sentAt, receivedAt, onFinished }: { userId: string | null; open: KruOpenAttemptResponse; sentAt: number; receivedAt: number; onFinished: (r: KruResultResponse, byClock: boolean) => void }) {
  const [restored] = useState(() => restoreUnsaved(userId, open));
  // The clock ran out here, so the send was not the learner's own.
  const byClock = useRef(false);
  const [state, setStateRaw] = useState<KruAttemptState>(restored ?? open.state ?? EMPTY_ATTEMPT_STATE);
  // The latest state, for merging when another page's save is found (mergeAttemptStates).
  const stateRef = useRef(state);
  const setState = (next: KruAttemptState) => {
    stateRef.current = next;
    setStateRaw(next);
  };
  // The saved state this page's answers build on: what it opened with, or a newer one it merged.
  // A newer page takes over only from it, so answers the page before saved meanwhile are not lost.
  const base = useRef<KruSnapshotRef>({ epoch: open.savedEpoch, seq: open.savedSeq });
  // Submitted and scored: a save answered late must not write a device copy again.
  const finished = useRef(false);
  const keepTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingKeep = useRef<{ seq: number; state: KruAttemptState } | null>(null);
  const cancelKeep = () => {
    if (keepTimer.current) {
      clearTimeout(keepTimer.current);
      keepTimer.current = null;
    }
    pendingKeep.current = null;
  };
  /** The device copy of this page's answers (for restoreUnsaved); false if it could not be kept. */
  const keep = (n: number, next: KruAttemptState) => {
    cancelKeep();
    return !!userId && !finished.current && writeKruUnsaved(userId, open.attemptId, { epoch: open.pageEpoch, seq: n, state: next, base: base.current });
  };
  /** Cursor-only moves coalesce into one localStorage write instead of serializing on every tap/key. */
  const scheduleKeepCursor = (n: number, next: KruAttemptState) => {
    if (!userId || finished.current) return;
    pendingKeep.current = { seq: n, state: next };
    if (keepTimer.current) clearTimeout(keepTimer.current);
    keepTimer.current = setTimeout(() => {
      keepTimer.current = null;
      const item = pendingKeep.current;
      pendingKeep.current = null;
      if (item && !finished.current && !ended.current && !submitted.current) {
        setMemoryOnly(!writeKruUnsaved(userId, open.attemptId, { epoch: open.pageEpoch, seq: item.seq, state: item.state, base: base.current }));
      }
    }, 400);
  };
  const flushKeep = () => {
    if (!pendingKeep.current) return;
    const item = pendingKeep.current;
    cancelKeep();
    if (userId && !finished.current && !ended.current && !submitted.current) {
      writeKruUnsaved(userId, open.attemptId, { epoch: open.pageEpoch, seq: item.seq, state: item.state, base: base.current });
    }
  };
  const [merged, setMerged] = useState(false);
  // The attempt is gone (a restart in another tab dropped it): nothing more is saved from here.
  const [gone, setGone] = useState(false);
  // A submit found answers saved on another page and merged them: the learner sends again, also
  // when the time is up (no automatic send of answers they haven't seen).
  const holdAuto = useRef(false);
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;
  // How far the Worker's clock is ahead of this device's (from the open answer; 0 if not sent). The
  // reading was taken somewhere between the request leaving (sentAt) and now, so it is matched to
  // sentAt: the estimate is never behind the Worker, and the countdown never shows more time than
  // is left, however slow the answer was (the Worker's own cutoff still decides). Change times use
  // the same clock, so two devices order their edits by the Worker's time, not their own.
  const skew = useRef(typeof open.serverNow === 'number' ? open.serverNow - sentAt : 0);
  // For ordering edits across devices: the Worker's reading matched to when its answer arrived, so
  // the open request's outbound delay is not added to this device's edit times.
  const editSkew = useRef(typeof open.serverNow === 'number' ? open.serverNow - receivedAt : 0);
  // This device's clock, advanced by elapsed time that a wall-clock change (a timezone or manual
  // adjustment) can't move, for the countdown and for edit times.
  const clock = useRef({ wall: Date.now(), mono: typeof performance !== 'undefined' ? performance.now() : 0 });
  const nowMs = useCallback(() => (typeof performance !== 'undefined' ? clock.current.wall + (performance.now() - clock.current.mono) : Date.now()), []);
  const [expired, setExpired] = useState(() => open.deadline !== null && remainingSeconds(open.deadline, Date.now() + skew.current) === 0);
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
    cancelKeep();
    if (save.current) clearTimeout(save.current);
    setTrialOver(true);
  };
  const [unsaved, setUnsaved] = useState(false);
  // The latest answers are in memory only: the device copy could not be written (storage full or blocked).
  const [memoryOnly, setMemoryOnly] = useState(false);
  const [timeUp, setTimeUp] = useState(false);
  // Scored already (see loadResult): the test is replaced by the result, or by a retry while it can't load.
  const [finishedState, setFinishedState] = useState<'loading' | 'failed' | null>(null);
  const alive = useRef(true);
  // final: one last send after the page closed (no retries then, see below).
  const flush = useCallback(async (final = false) => {
    if ((!alive.current && !final) || ended.current || inFlight.current || !pending.current || submitted.current) return;
    const snapshot = pending.current;
    pending.current = null;
    inFlight.current = true;
    try {
      await kruApi.saveState(open.attemptId, snapshot.state, open.pageEpoch, snapshot.seq, base.current, userId ?? undefined);
      inFlight.current = false;
      // The server's saved state is now this save: later answers (and their device copies) build
      // on it, so a change back to an earlier answer still counts as a change on reopen.
      base.current = { epoch: open.pageEpoch, seq: snapshot.seq };
      // (pending may have been set again while the save was in flight: TypeScript can't see that.)
      const later = pending.current as { state: KruAttemptState; seq: number } | null;
      if (later) keep(later.seq, later.state);
      if (userId) clearKruUnsaved(userId, open.attemptId, { epoch: open.pageEpoch, seq: snapshot.seq });
      if (pending.current) void flush(!alive.current);
      else if (alive.current) {
        setUnsaved(false);
        setMemoryOnly(false);
      }
    } catch (e) {
      inFlight.current = false;
      if (trialEnded(e)) {
        ended.current = true;
        cancelKeep();
        if (save.current) clearTimeout(save.current);
        if (alive.current) setTrialOver(true);
        return;
      }
      // Time is up: answers changed after it are not counted, and a late submit scores the last
      // saved ones. Say so; nothing more can be saved. (Already sent: nothing to save either.)
      // The page before saved after this one opened: merge, then save the merged answers.
      const snap = snapshotOf(e);
      if (snap) {
        if (open.deadline !== null && remainingSeconds(open.deadline, nowMs() + skew.current) === 0) {
          holdAuto.current = true;
        }
        adopt(snap);
        if (alive.current || pending.current) void flush(!alive.current);
        return;
      }
      // Dropped ("เริ่มใหม่" in another tab or device): no retry, and the copy goes with it.
      if (e instanceof ApiError && e.status === 404) {
        ended.current = true;
        cancelKeep();
        if (save.current) clearTimeout(save.current);
        if (userId) clearKruUnsaved(userId, open.attemptId);
        if (alive.current) setGone(true);
        return;
      }
      // Signed out or another account here: no retry loop. The device copy stays under this learner,
      // and the account is checked (this page leaves when the learner is no longer the same).
      if (e instanceof ApiError && (e.status === 401 || e.code === 'account_changed')) {
        if (save.current) clearTimeout(save.current);
        pending.current = pending.current ?? snapshot;
        if (alive.current) setUnsaved(true);
        void refreshKruMe().catch(() => undefined);
        return;
      }
      // Already scored (a send whose answer was lost went through): nothing more is saved; show
      // the stored result for this learner.
      if (e instanceof ApiError && e.code === 'already_finished') {
        ended.current = true;
        cancelKeep();
        if (save.current) clearTimeout(save.current);
        if (userId) clearKruUnsaved(userId, open.attemptId);
        if (alive.current) setFinishedState('loading');
        loadResult();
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

  /** The stored result of an attempt scored elsewhere (a send whose answer was lost): retried on failure. */
  function loadResult() {
    void kruApi.openAttempt(open.attemptId, userId ?? undefined).then(
      (r) => {
        if (r.status === 'finished' && alive.current) {
          finished.current = true;
          onFinishedRef.current(r as KruResultResponse, byClock.current);
        } else if (alive.current) setFinishedState('failed');
      },
      () => {
        if (alive.current) setFinishedState('failed');
      },
    );
  }

  /** Takes another page's newer saved state as the base and queues this page's answers merged on it. */
  function adopt(snap: KruSnapshotChanged) {
    const next = mergeAttemptStates(stateRef.current, snap.state);
    base.current = { epoch: snap.epoch, seq: snap.seq };
    seq.current += 1;
    pending.current = { state: next, seq: seq.current };
    setMemoryOnly(!keep(seq.current, next));
    // Kept even after the page closed: a later merge builds on it.
    stateRef.current = next;
    if (alive.current) {
      setState(next);
      setMerged(true);
    }
  }
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const retry = () => void flush();
    // Closing the tab, switching app or locking the phone sends the newest answers now, without
    // waiting for the autosave timer (the device copy keeps them either way).
    const leave = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
      flushKeep();
      if (save.current) clearTimeout(save.current);
      void flush();
    };
    window.addEventListener('online', retry);
    window.addEventListener('pagehide', leave);
    document.addEventListener?.('visibilitychange', leave);
    return () => {
      window.removeEventListener?.('online', retry);
      window.removeEventListener?.('pagehide', leave);
      document.removeEventListener?.('visibilitychange', leave);
    };
  }, [flush]);
  // A device copy held back while a deletion of this account was unsettled: once that check clears
  // it, the answers the server hasn't confirmed are kept again (the newest, under the newest number).
  useEffect(
    () =>
      onKruWritesChange(() => {
        if (!userId || kruWritesBlocked(userId) || ended.current || submitted.current) return;
        if (pending.current || inFlight.current) keep(seq.current, stateRef.current);
      }),
    [userId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const flushRef = useRef(flush);
  flushRef.current = flush;
  const flushKeepRef = useRef(flushKeep);
  flushKeepRef.current = flushKeep;
  useEffect(() => {
    alive.current = true;
    // Answers restored from the page before: save them now, as this page's first change.
    if (restored) {
      seq.current += 1;
      pending.current = { state: restored, seq: seq.current };
      setMemoryOnly(!keep(seq.current, restored));
      void flushRef.current();
    }

    return () => {
      // Leaving the test page sends the latest answers once (also the ones the 800 ms autosave was
      // still waiting on), right away or after the save in flight, and stops every retry: a late
      // retry could overwrite answers given since in a resumed attempt.
      flushKeepRef.current();
      alive.current = false;
      if (save.current) clearTimeout(save.current);
      save.current = null;
      void flushRef.current(true);
    };
  }, []);
  const q = open.questions[state.current]!;
  const answered = open.questions.filter((x) => state.answers[x.id] !== undefined && state.answers[x.id] !== null).length;

  const update = (next: KruAttemptState) => {
    // Sent already (a submit in flight): answers are fixed until it fails.
    if (submitted.current || gone) return;
    // Time is up: the answers are fixed as they were (a failed automatic send retries with them).
    if (open.deadline !== null && remainingSeconds(open.deadline, nowMs() + skew.current) === 0) return;
    const cursorOnly = next.answers === stateRef.current.answers && next.flagged === stateRef.current.flagged;
    // Each changed answer and flag gets the time of this change, for merging pages.
    next = stampChanges(stateRef.current, next, Math.round(nowMs() + editSkew.current));
    setState(next);
    // Strictly increasing, so two changes in the same millisecond keep their order.
    seq.current += 1;
    pending.current = { state: next, seq: seq.current };
    // Answer/flag edits persist immediately; cursor-only moves debounce localStorage writes.
    if (cursorOnly) scheduleKeepCursor(seq.current, next);
    else setMemoryOnly(!keep(seq.current, next));
    if (save.current) clearTimeout(save.current);
    save.current = setTimeout(() => void flush(), 800);
  };

  const submit = useCallback(async () => {
    // Another page runs this attempt now: its answers are the ones that count, not this page's.
    if (submitted.current || takenOver || ended.current) return;
    submitted.current = true;
    funnel('set_submit');
    setBusy(true);
    setError('');
    try {
      cancelKeep();
      if (save.current) clearTimeout(save.current);
      const r = await kruApi.submit(
        open.attemptId,
        open.questions.map((x) => ({ questionId: x.id, choice: stateRef.current.answers[x.id] ?? null })),
        open.pageEpoch,
        base.current,
        userId ?? undefined,
      );
      finished.current = true;
      cancelKeep();
      if (userId) clearKruUnsaved(userId, open.attemptId);
      onFinishedRef.current(r, byClock.current);
    } catch (e) {
      submitted.current = false;
      if (open.deadline !== null && remainingSeconds(open.deadline, nowMs() + skew.current) === 0) {
        holdAuto.current = true;
        setExpired(true);
      }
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
      // The session is gone or someone else's: learn who is signed in now. The draft stays under its
      // own learner (never replayed under the new session).
      if (e instanceof ApiError && (e.status === 401 || e.code === 'account_changed')) void refreshKruMe().catch(() => undefined);
      setError(errorMessage(e, 'ส่งคำตอบไม่สำเร็จ ตรวจการเชื่อมต่อแล้วลองอีกครั้ง'));
      // The send cancelled the pending autosave: save the latest answers again in the meantime.
      if (pending.current) {
        setUnsaved(true);
        void flush();
      }
    } finally {
      setBusy(false);
    }
  }, [open, flush, takenOver, trialOver, userId, nowMs]);

  const submitRef = useRef(submit);
  submitRef.current = submit;
  const handleTimeUp = useCallback(() => {
    setExpired(true);
    if (!holdAuto.current) {
      byClock.current = true;
      void submitRef.current();
    }
  }, []);

  const go = (i: number) => {
    const current = Math.max(0, Math.min(open.questions.length - 1, i));
    // After the deadline (or once the attempt is gone) the learner may still look at other questions,
    // e.g. the answers a send merged in: moving changes no answer or flag and saves nothing.
    if (gone || (open.deadline !== null && remainingSeconds(open.deadline, nowMs() + skew.current) === 0)) {
      setState({ ...stateRef.current, current });
      return;
    }
    update({ ...state, current });
  };
  // Keyboard (web): arrows move between questions, 1-4 or A-D pick a choice. Ignored while typing
  // in a field and with Ctrl/Alt/Cmd held, so the browser's own shortcuts keep working.
  const keys = useRef({ go, update, state, q, locked: false });
  keys.current = { go, update, state, q, locked: busy || gone || expired };
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const k = keys.current;
      if (e.key === 'ArrowRight') k.go(k.state.current + 1);
      else if (e.key === 'ArrowLeft') k.go(k.state.current - 1);
      else {
        const n = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : 'abcd'.indexOf(e.key.toLowerCase());
        if (n >= 0 && n < k.q.choices.length && !k.locked) k.update({ ...k.state, answers: { ...k.state.answers, [k.q.id]: n } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const flaggedSet = useMemo(() => new Set(state.flagged), [state.flagged]);
  const flagged = flaggedSet.has(q.id);
  // The number box: as many 44 px columns as fit, each a little wider, so the last one ends at the box's edge.
  const [gridW, setGridW] = useState(0);
  const cols = Math.max(1, Math.floor((gridW + CELL_GAP) / (44 + CELL_GAP)));
  const cellW = gridW ? Math.floor(((gridW - (cols - 1) * CELL_GAP) / cols) * 100) / 100 : 44;

  if (trialOver) return <KruPage><TrialGate /></KruPage>;
  if (finishedState === 'loading') return <KruPage><Loading /></KruPage>;
  if (finishedState === 'failed') {
    return (
      <KruPage>
        <ErrorState
          message="ชุดนี้ส่งคำตอบและได้คะแนนแล้ว แต่โหลดผลไม่สำเร็จ ลองอีกครั้ง"
          onRetry={() => {
            setFinishedState('loading');
            loadResult();
          }}
        />
      </KruPage>
    );
  }
  const testBar = <TestBar at={state.current + 1} total={open.questions.length} deadline={open.deadline} skewRef={skew} nowMs={nowMs} onTimeUp={handleTimeUp} />;
  return (
    <KruPage testID="kru-test" noByline pinned={Platform.OS === 'web' ? undefined : testBar}>
      <View className="gap-5">
      {Platform.OS === 'web' ? testBar : null}
      <View className="flex-row flex-wrap items-start gap-10">
        <View className="min-w-full sm:min-w-[300px] flex-[2] gap-5">
          <View className="flex-row flex-wrap items-center gap-3">
            <Highlight size="small">{open.set.title}</Highlight>
            <Text variant="small" tone="muted">
              {open.questions.length} ข้อ
            </Text>
          </View>
          <KruQuestionBody question={q} testID="test-question" variant="question" />
          {/* Fixed while the submit is on its way: a change then could no longer be sent. */}
          <ChoiceList large question={q} choice={state.answers[q.id]} onChoose={busy || gone || expired ? undefined : (c) => update({ ...state, answers: { ...state.answers, [q.id]: c } })} />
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
              <Button
                variant="outline"
                size="sm"
                label="โหลดหน้าใหม่"
                onPress={() => {
                  if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
                    window.location.reload();
                  } else {
                    router.replace(`/kru/attempt?id=${encodeURIComponent(open.attemptId)}`);
                  }
                }}
              />
            </View>
          ) : null}
          {merged && !error ? (
            <Text testID="test-merged" variant="small" tone="muted">
              รวมคำตอบที่บันทึกจากอีกหน้าเข้ามาแล้ว ข้อที่ตอบในหน้านี้ใช้คำตอบของหน้านี้
            </Text>
          ) : null}
          {memoryOnly && !unsaved && !timeUp && !takenOver && !gone ? (
            <Text variant="small" tone="warning" testID="test-memory-only">
              เครื่องนี้เก็บสำเนาคำตอบไม่ได้ (พื้นที่เต็มหรือถูกบล็อก) ถ้าปิดหน้านี้ก่อนบันทึกสำเร็จ คำตอบล่าสุดอาจหาย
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
          {/* L's rule: ส่งคำตอบ shows only on the last question (or once time is up so retry stays accessible). */}
          <View className="mt-2 flex-row items-center justify-between gap-3">
            <Button variant="outline" label="ย้อนกลับ" onPress={() => go(state.current - 1)} disabled={state.current === 0} />
            {state.current === open.questions.length - 1 || timeUp || expired ? (
              <Button label="ส่งคำตอบ" onPress={() => setConfirm(true)} disabled={takenOver || gone || busy} testID="test-submit" />
            ) : (
              <Button label="ถัดไป" onPress={() => go(state.current + 1)} testID="test-next" />
            )}
          </View>
        </View>
        <Card testID="test-panel" tone="cream" size="card" outline={false} className="min-w-full flex-1 gap-4 !px-5 sm:min-w-[284px] lg:max-w-[360px]">
          <ProgressLine pct={Math.round((answered / open.questions.length) * 100)} />
          <Text variant="small">
            ตอบแล้ว {answered} / {open.questions.length}
          </Text>
          <View className="flex-row flex-wrap" style={{ gap: CELL_GAP }} testID="test-grid" onLayout={(e) => setGridW(e.nativeEvent.layout.width)}>
            {open.questions.map((x, i) => {
              const isAnswered = state.answers[x.id] !== undefined && state.answers[x.id] !== null;
              const isFlagged = flaggedSet.has(x.id);
              const current = i === state.current;
              return (
                <Pressable
                  key={x.id}
                  accessibilityRole="button"
                  accessibilityLabel={`ข้อ ${i + 1}${isAnswered ? ' ตอบแล้ว' : ''}${isFlagged ? ' ทำเครื่องหมาย' : ''}`}
                  accessibilityState={{ selected: current }}
                  onPress={() => go(i)}
                  style={{ width: cellW }}
                  className={`h-11 items-center justify-center rounded-[10px] ${current ? 'bg-white' : 'active:bg-white/60'}`}
                >
                  <Text variant="h4" weight={isAnswered ? 'bold' : 'regular'} tone={isAnswered ? 'ink' : 'muted'} className={current ? 'underline' : ''}>
                    {i + 1}
                  </Text>
                  {isFlagged ? <View style={{ backgroundColor: color.sky }} className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border-[1.5px] border-cocoa-900" /> : null}
                </Pressable>
              );
            })}
          </View>
          <Text variant="caption" tone="muted">
            ตัวบาง ยังไม่ตอบ · ตัวหนา ตอบแล้ว · จุดฟ้า ทำเครื่องหมาย
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: takenOver || gone || busy }}
            disabled={takenOver || gone || busy}
            onPress={() => update({ ...state, flagged: flagged ? state.flagged.filter((f) => f !== q.id) : [...state.flagged, q.id] })}
            testID="test-flag"
            className={`min-h-[40px] flex-row items-center gap-2 self-start ${takenOver || gone || busy ? 'opacity-40' : ''}`}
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

const STICKY: ViewStyle = Platform.OS === 'web' ? ({ position: 'sticky', top: 0, zIndex: 5 } as unknown as ViewStyle) : {};

/** Always on screen during a test: the question number and an isolated 1s timer. Orange in the last 10 minutes, red in the last one. */
function TestBar({
  at,
  total,
  deadline,
  skewRef,
  nowMs,
  onTimeUp,
}: {
  at: number;
  total: number;
  deadline: number | null;
  skewRef: { current: number };
  nowMs: () => number;
  onTimeUp: () => void;
}) {
  const [left, setLeft] = useState<number | null>(() => (deadline === null ? null : remainingSeconds(deadline, nowMs() + skewRef.current)));
  const onTimeUpRef = useRef(onTimeUp);
  onTimeUpRef.current = onTimeUp;
  const firedRef = useRef<number | null>(null);
  useEffect(() => {
    if (deadline === null) {
      setLeft(null);
      return;
    }
    const tick = () => {
      const next = remainingSeconds(deadline, nowMs() + skewRef.current);
      setLeft(next);
      if (next <= 0 && firedRef.current !== deadline) {
        firedRef.current = deadline;
        onTimeUpRef.current();
      }
      return next;
    };
    if (tick() <= 0) return;
    const t = setInterval(() => {
      if (tick() <= 0) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [deadline, skewRef, nowMs]);

  const level = left === null || left > 600 ? 0 : left > 60 ? 1 : 2;
  const look = [
    { bg: color.white, line: '#E5DDD3' },
    { bg: '#FFE9D9', line: color.warning },
    { bg: '#FBE0E1', line: color.danger },
  ][level]!;
  return (
    <View style={{ ...STICKY, backgroundColor: look.bg, borderColor: look.line }} className="flex-row items-center justify-between gap-3 border-b-[1.5px] px-4 py-2 web:-mx-4 web:md:mx-0" testID="test-bar">
      <Text variant="body" weight="medium">
        ข้อ {at} / {total}
      </Text>
      {left === null ? (
        <Text variant="small" tone="muted">ไม่จับเวลา</Text>
      ) : (
        <View className="flex-row items-center gap-2">
          <Text variant="small" weight={level ? 'bold' : 'regular'} tone={level ? 'ink' : 'muted'} testID="test-time-note">
            {level === 2 ? 'นาทีสุดท้าย' : level === 1 ? 'ใกล้หมดเวลา' : 'เหลือเวลา'}
          </Text>
          <Text variant="h3" testID="test-timer" style={{ fontVariant: ['tabular-nums'] }}>
            {formatClock(left)}
          </Text>
        </View>
      )}
    </View>
  );
}

/** Confetti pieces of the celebration (sticker set), placed once. */
const CONFETTI_PIECES: StickerName[] = [
  'reward-confetti-yellow-square',
  'reward-confetti-coral-curl',
  'reward-confetti-pink-square',
  'reward-confetti-teal-streamer',
  'reward-confetti-violet-twist',
  'reward-sparkle',
];
const CONFETTI = Array.from({ length: 22 }, (_, i) => ({
  left: `${(i * 37) % 100}%` as const,
  top: `${(i * 53) % 70}%` as const,
  name: CONFETTI_PIECES[i % CONFETTI_PIECES.length]!,
  tilt: (i * 47) % 180,
  size: 26 + (i % 3) * 10,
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
    <Animated.View style={{ transform: [{ translateY: y }] }}>
      <Sticker name="reward-coin" size={104} />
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
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', onKey);
    }
    return () => {
      clearTimeout(t);
      if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('keydown', onKey);
      }
    };
  }, [onDone]);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="แตะเพื่อข้าม" onPress={onDone} testID="celebration" style={{ backgroundColor: color.backdrop }} className="absolute inset-0 items-center justify-center gap-6 overflow-hidden p-6">
      {CONFETTI.map((c, i) => (
        <View key={i} pointerEvents="none" style={{ position: 'absolute', left: c.left, top: c.top }}>
          <Sticker name={c.name} size={c.size} tilt={c.tilt} />
        </View>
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

type SubjectScore = { id: string; title: string; topics: KruResultResponse['byTopic']; correct: number; total: number; full: number; earned: number };
/** The subject colours of the landing page's lesson cards: English, analysis, good teacher. */
const SUBJECT_TINT = ['#D6EFFC', '#FFEDB8', '#FFD9E2'];

/** One subject of the result (L, 2026-12-24): its total and its topics. On a phone the topics are a drop-down; on iPad and desktop they always show. */
function SubjectFold({ group: g, index, passPct }: { group: SubjectScore; index: number; passPct: number }) {
  const { width } = useWindowDimensions();
  const fold = width < 768;
  const narrowColumn = !fold && width < 1024;
  const [open, setOpen] = useState(false);
  const pct = g.total ? Math.round((100 * g.correct) / g.total) : 0;
  const bar = (p: number) => (p >= passPct ? '#2E9B57' : '#F08A3C');
  const head = (
    <>
      <View className="flex-row items-center gap-3">
        <Text variant="h4" className="flex-1">
          {g.title}
        </Text>
        <Text variant="h4">{g.full ? `${g.earned}/${g.full}` : `${g.correct}/${g.total}`}</Text>
        {fold ? (
          <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
            <Icon name="chevron-down" size={22} color={color.ink} />
          </View>
        ) : null}
      </View>
      <PassBar pct={pct} passPct={passPct} fill={bar(pct)} showLabel={false} label={g.title} />
    </>
  );
  return (
    <View testID={`result-subject-${g.id}`} style={{ backgroundColor: SUBJECT_TINT[index % 3]!, borderColor: color.cocoa }} className="overflow-hidden rounded-[22px] border-[1.5px] md:flex-1">
      {fold ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((x) => !x)} testID={`result-fold-${g.id}`} className="gap-3 px-5 py-4">
          {head}
        </Pressable>
      ) : (
        <View className="gap-3 px-5 py-4">{head}</View>
      )}
      {open || !fold ? (
        <View className="mx-2 mb-2 rounded-[16px] md:flex-1 bg-white px-4 py-1.5">
          {g.topics.map((t, i) => (
            <View key={t.topicId} className={`flex-row flex-wrap content-center items-center gap-x-3 gap-y-1.5 py-3 md:grow ${i ? 'border-t border-cocoa-200' : ''}`}>
              <Text variant="small" className="min-w-0 flex-1">
                {t.title}
              </Text>
              <Text variant="small" weight="bold" className="w-12 text-right">
                {t.correct}/{t.total}
              </Text>
              <View style={{ width: narrowColumn ? '100%' : 64, backgroundColor: '#EFE8E1' }} className="h-2 overflow-hidden rounded-full">
                <View style={{ width: `${t.pct}%`, backgroundColor: bar(t.pct) }} className="h-full rounded-full" />
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Answers shown at a time: a full set can have 80 wrong ones. */
const REVIEW_STEP = 10;

function Results({ result, openAll, timeUp, onTimeUpSeen }: { result: KruResultResponse; openAll: boolean; /** The clock just ran out on this page and sent the answers. */ timeUp: boolean; onTimeUpSeen: () => void }) {
  const { catalog } = useKruCatalog();
  const [all, setAll] = useState(openAll);
  const a = result.attempt;
  const kind = a.kind;
  const isSpecial = kind === 'mistakes' || kind === 'daily';
  const part = kruPart(catalog, result.set.partId);
  const backHref = kind === 'mistakes' ? `/kru/mistakes?part=${part?.id ?? 'a'}` : kind === 'daily' ? '/kru' : part ? `/kru/part?id=${part.id}` : '/kru';
  // The attempt's score: a full set weights subjects by their marks (not correct / total).
  const pct = attemptPct(a);
  const wrong = useMemo(() => result.review.filter((r) => !r.correct), [result.review]);
  const questionIndexById = useMemo(
    () => new Map(result.questions.map((q, idx) => [q.id, idx])),
    [result.questions],
  );
  // One next step after a set: the lesson for the topic that went worst.
  const next = isSpecial || !part ? null : lessonForWeakest(result.byTopic, lessonsOf(catalog, part.id as KruPartId));
  const list = all ? result.review : wrong;
  const [shownCount, setShownCount] = useState(REVIEW_STEP);
  const left = list.length - shownCount;
  // A full set: the topics sit under their subject, in the part's order, each subject with its marks.
  const groups =
    result.set.kind === 'full' && part
      ? part.subjects
          .map((s) => {
            const topics = s.topics.flatMap((x) => result.byTopic.filter((t) => t.topicId === x.id));
            const correct = topics.reduce((n, t) => n + t.correct, 0);
            const total = topics.reduce((n, t) => n + t.total, 0);
            return { id: s.id, title: s.shortTitle, topics, correct, total, full: s.fullMarks, earned: total ? Math.round((s.fullMarks * correct) / total) : 0 };
          })
          .filter((g) => g.total > 0)
      : [{ id: 'all', title: 'รายหัวข้อ', topics: result.byTopic, correct: a.correct, total: a.total, full: 0, earned: 0 }];
  const subjects = (
    <View className="gap-3 md:flex-row md:items-stretch lg:gap-4" testID="result-subjects">
      {groups.map((g, i) => (
        <SubjectFold key={g.id} group={g} index={i} passPct={result.passPct} />
      ))}
    </View>
  );
  return (
    <KruPage testID="kru-results">
      <BackLink href={backHref} />
      <View className="flex-row flex-wrap items-center gap-3">
        <Highlight size="small">ผลการฝึก</Highlight>
        <Text variant="small" tone="muted">
          {result.set.title}
        </Text>
      </View>
      <View testID="result-score" {...onDarkSurface} className="rounded-[32px] bg-cocoa-900 px-6 py-7 md:rounded-[45px] md:px-[60px] md:py-10">
        <View className="flex-row items-center justify-between gap-4">
          <View className="flex-1 gap-2">
            <Text variant="display" tone="honey" testID="result-pct">
              {pct}%
            </Text>
            <Text variant="lead" tone="white">
              {result.set.kind === 'full' ? `ได้ ${groups.reduce((n, g) => n + g.earned, 0)} จาก ${groups.reduce((n, g) => n + g.full, 0)} คะแนน` : `ถูก ${a.correct} จาก ${a.total} ข้อ`}
            </Text>
            <Text variant="small" tone="white70">
              {result.passed ? 'ผ่าน' : 'ยังไม่ผ่าน'}เกณฑ์ {result.passPct}%{'\n'}ใช้เวลา {formatClock(a.usedSec)}
            </Text>
          </View>
          {/* Pass: thumbs up. Below the pass line: "try again" (kind, never a sad face). */}
          <View className="items-center justify-center rounded-full border-[1.5px] border-cocoa-ink bg-hive-200 p-1.5">
            <Sticker name={result.passed ? 'bee-thumbs-up' : 'bee-try-again'} size={92} testID="result-bee" />
          </View>
        </View>
      </View>
      {subjects}
      <View className="mt-6 flex-row flex-wrap items-center justify-between gap-3">
        <Highlight size="h2">{all ? `เฉลยทั้งหมด (${result.review.length} ข้อ)` : `เฉลยข้อที่ผิด (${wrong.length} ข้อ)`}</Highlight>
        <Button variant="outline" label={all ? 'ดูเฉพาะข้อที่ผิด' : 'ดูเฉลยทั้งหมด'} onPress={() => { setAll((x) => !x); setShownCount(REVIEW_STEP); }} testID="toggle-all" />
      </View>
      <View className="gap-5" testID="review-list">
        {list.slice(0, shownCount).map((r) => {
          const i = questionIndexById.get(r.questionId);
          if (i === undefined) return null;
          return <NumberedQuestion key={r.questionId} n={i + 1} question={result.questions[i]!} choice={r.choice} review={r} savable />;
        })}
        {list.length === 0 ? (
          <Card tone="white" size="card">
            <Text variant="h4">ถูกทุกข้อ เก่งมาก!</Text>
          </Card>
        ) : null}
        {left > 0 ? (
          <Button
            block
            variant="outline"
            label={`ดูต่ออีก ${Math.min(REVIEW_STEP, left)} ข้อ${left > REVIEW_STEP ? ` (เหลือ ${left} ข้อ)` : ''}`}
            onPress={() => setShownCount((n) => n + REVIEW_STEP)}
            testID="review-more"
          />
        ) : null}
      </View>
      {next ? (
        <Card testID="result-next" tone="honey" size="card" className="flex-row flex-wrap items-center gap-5">
          <Sticker name="bee-hold-pencil" size={88} />
          <View className="min-w-[200px] flex-1 gap-1">
            <Text variant="h4">{`ทบทวนเรื่อง ${next.lesson.title} ก่อนเลย`}</Text>
            <Text variant="small">{`หัวข้อนี้ถูก ${next.topic.correct} จาก ${next.topic.total} ข้อ อ่านจบแล้วกลับมาลองใหม่นะ`}</Text>
          </View>
          <View className="min-w-full md:min-w-0">
            <Button block href={`/kru/lesson?id=${next.lesson.id}`} label="อ่านบทนี้" testID="result-next-lesson" />
          </View>
        </Card>
      ) : null}
      <View className="flex-row flex-wrap gap-3">
        {!isSpecial ? (
          <Button label="ฝึกชุดนี้อีกครั้ง" onPress={() => router.push(`/kru/set?id=${result.set.id}`)} />
        ) : kind === 'mistakes' ? (
          <Button href={`/kru/mistakes?part=${part?.id ?? 'a'}`} label="กลับไปสมุดข้อผิด" />
        ) : (
          <Button href="/kru" label="กลับหน้าแรก" />
        )}
        {wrong.length > 0 && kind !== 'mistakes' ? (
          <Button variant="honey" href={`/kru/mistakes?part=${part?.id ?? 'a'}`} label="ทบทวนข้อที่ผิดทั้งหมด" testID="result-mistakes-link" />
        ) : null}
        {part && !isSpecial ? (
          <Button variant="outline" href={`/kru/part?id=${part.id}`} label={`กลับหน้า ${part.title}`} />
        ) : null}
      </View>
      <NoticePopup
        visible={timeUp}
        onClose={onTimeUpSeen}
        sticker="bee-hourglass"
        title="หมดเวลาแล้ว"
        line={`ส่งคำตอบให้แล้ว ตอบไป ${result.review.filter((r) => r.choice !== null).length} จาก ${a.total} ข้อ`}
        action={{ label: 'ดูผล', onPress: onTimeUpSeen, testID: 'time-out-ok' }}
        testID="time-out"
      />
    </KruPage>
  );
}
