import type { KruMeResponse } from '@beeready/shared';
import { router } from 'expo-router';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { ApiError } from './api';
import { kruApi, needsSignIn, setKruExpectedUser, trialEnded } from './kru-api';
import { toastError } from './kru-toast';

/** Loads `load()` once (and on reload()), sending signed-out visitors to the log-in page. */
/**
 * Loads page data. A failure the page has no place for (a block of the page, not the whole page)
 * shows a toast; pass `toast: false` where the page shows its own ErrorState. Sign-in problems go
 * to log-in, and trial_ended / not_found are the page's to show (plan gate, "not found").
 */
export function useKruData<T>(load: () => Promise<T>, deps: unknown[] = [], opts: { toast?: boolean } = {}) {
  const [state, setState] = useState<{ data: T | null; error: unknown; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    load().then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (error) => {
        if (!alive) return;
        if (needsSignIn(error)) router.replace('/kru/login');
        else if (opts.toast !== false && !trialEnded(error) && !(error instanceof ApiError && error.code === 'not_found')) {
          toastError(error, 'โหลดข้อมูลบางส่วนไม่สำเร็จ ลองโหลดหน้าใหม่');
        }
        setState({ data: null, error, loading: false });
      },
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...deps]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

// The signed-in learner (header pill, avatar menu, greetings), shared by every page.
let me: KruMeResponse | null = null;
let meLoading: Promise<void> | null = null;
/** The last load failed (not a sign-in problem: those redirect to log-in). */
let meFailed = false;
/**
 * The last load was refused for sign-in (session over), whichever load it was: the page's own, a
 * retry from MeRetry, a refresh after a save. Pages that need a learner go to log-in on it.
 */
let meSignedOut = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** The learner as last loaded (for building a save from the newest data). */
export function getKruMe(): KruMeResponse | null {
  return me;
}

/** Bumped by every load and every direct set: only the latest one may publish the learner. */
let meGen = 0;

function applyKruMe(value: KruMeResponse | null) {
  me = value;
  setKruExpectedUser(value?.user.id ?? null);
  emit();
}

export function setKruMe(value: KruMeResponse | null) {
  meGen += 1;
  if (value) meSignedOut = false;
  // No learner set on purpose (signed out, or about to load the new one): an earlier failed load
  // says nothing about it, and must not keep pages that wait for a learner showing the old one.
  else meFailed = false;
  applyKruMe(value);
}

/**
 * A sign-in or sign-up the server accepted: the learner shown before is dropped, and an earlier
 * "not signed in" answer no longer counts (a failed reload then shows a retry, not the login page).
 */
export function kruSignedIn() {
  meSignedOut = false;
  setKruMe(null);
}

// Another tab may have signed out or in as someone else: a tab coming back to the front reloads the
// learner, so the cached profile is not shown for an account that is no longer the session's.
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  const revalidate = () => {
    if (document.visibilityState === 'visible' && me) refreshKruMe().catch(() => undefined);
  };
  document.addEventListener('visibilitychange', revalidate);
  window.addEventListener('focus', revalidate);
}

export function refreshKruMe(): Promise<void> {
  const gen = ++meGen;
  const loading: Promise<void> = kruApi
    .me()
    .then(
      (value) => {
        // An older load answering late (say the header's, after a sign-in's newer one) changes nothing.
        if (gen !== meGen) return;
        meFailed = false;
        meSignedOut = false;
        applyKruMe(value);
      },
      (e) => {
        if (gen !== meGen) throw e;
        // Only a sign-in rejection ends the learner shown. A failed refresh (offline, a server
        // error) keeps the learner already known; the page offers a retry (useKruMeFailed), and the
        // load runs again when the connection comes back.
        if (needsSignIn(e)) {
          meFailed = false;
          meSignedOut = true;
          applyKruMe(null);
        } else {
          meFailed = true;
          emit();
        }
        throw e;
      },
    )
    .finally(() => {
      // Settled: a later page may load again (after a failed load, it would otherwise wait forever).
      if (meLoading === loading) meLoading = null;
    });
  meLoading = loading;
  return loading;
}

// Back online after a failed load: load the learner again (a page left on "Loading" recovers).
if (typeof window !== 'undefined') {
  window.addEventListener?.('online', () => {
    if (meFailed && !meLoading) refreshKruMe().catch(() => undefined);
  });
}

/** The learner once loaded (starting the load if none runs); null if it failed. */
export async function kruMeReady(): Promise<KruMeResponse | null> {
  if (me) return me;
  if (!meLoading) refreshKruMe().catch(() => undefined);
  await meLoading?.catch(() => undefined);
  return me;
}

/** True when loading the learner failed (offline, server error): show a retry with refreshKruMe(). */
export function useKruMeFailed(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => meFailed,
    () => false,
  );
}

/** The learner, loaded once per page load. `requireProfile` sends sign-ups without one to register step 1. */
export function useKruMe(opts: { redirect?: boolean; requireProfile?: boolean } = { redirect: true, requireProfile: true }) {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => me,
    () => null,
  );
  const signedOut = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => meSignedOut,
    () => false,
  );
  useEffect(() => {
    if (me || meLoading) return;
    refreshKruMe().catch(() => undefined);
  }, [opts.redirect]);
  // Any load refused for sign-in (also a later refresh or a retry) ends at log-in; public pages
  // (redirect: false) stay open, and other failures keep the retry banner (useKruMeFailed).
  useEffect(() => {
    if (signedOut && !value && opts.redirect !== false) router.replace('/kru/login');
  }, [signedOut, value, opts.redirect]);
  useEffect(() => {
    if (value && !value.profile && opts.requireProfile !== false) router.replace('/kru/register?step=1');
  }, [value, opts.requireProfile]);
  return value;
}

/**
 * useKruData for one learner's data: loads only once the learner is known, sends them as the
 * expected owner (the Worker answers 409 account_changed for another session), and shows nothing
 * of a learner who is no longer the one signed in: another learner signing in drops the old data
 * and loads theirs. An account_changed answer reloads the learner first.
 */
export function useKruOwnedData<T>(load: (owner: string) => Promise<T>, deps: unknown[] = [], opts: { toast?: boolean } = {}) {
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => me,
    () => null,
  );
  const owner = current?.user.id ?? null;
  const r = useKruData<{ owner: string; data: T }>(
    // No learner yet: stays loading (the header loads the learner, or offers a retry).
    () => (owner ? load(owner).then((data) => ({ owner, data })) : new Promise<never>(() => undefined)),
    [owner, ...deps],
    opts,
  );
  const changed = r.error instanceof ApiError && r.error.code === 'account_changed';
  useEffect(() => {
    if (changed) refreshKruMe().catch(() => undefined);
  }, [changed]);
  const mine = r.data && r.data.owner === owner ? r.data.data : null;
  return { data: mine, error: mine ? null : r.error, loading: !mine && (r.loading || !owner || !!r.data), reload: r.reload };
}
