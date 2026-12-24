import { KRU_CATALOG, type KruCatalog, type KruMeResponse } from '@beeready/shared';
import { router } from 'expo-router';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { ApiError } from './api';
import { isSessionEvicted, kruApi, needsSignIn, onKruSessionEvicted, setKruExpectedUser, setSessionsEvictedNotifier, trialEnded } from './kru-api';
import { resetSaved } from './kru-saved';
import { showToast, toastError } from './kru-toast';
import { isLiffAutoLoginPending, markLiffSignedOut, useLiffAutoLoginPending } from './liff-auto-login';

setSessionsEvictedNotifier((msg) => showToast(msg));

/** Longest a page block may stay loading, whatever the network does (a little over the longest read deadline). */
export const LOAD_WATCHDOG_MS = 25_000;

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
    // A block never spins forever: whatever the request does (hangs, never settles), the load ends
    // as a failed one after LOAD_WATCHDOG_MS and the page shows its retry.
    let settled = false;
    const watchdog = setTimeout(() => {
      if (!alive || settled) return;
      settled = true;
      const err = new Error('load timed out');
      err.name = 'AbortError';
      setState((s) => ({ data: s.data, error: err, loading: false }));
    }, LOAD_WATCHDOG_MS);
    load().then(
      (data) => {
        clearTimeout(watchdog);
        if (!alive || settled) return;
        settled = true;
        setState({ data, error: null, loading: false });
      },
      (error) => {
        clearTimeout(watchdog);
        if (!alive || settled) return;
        settled = true;
        const dropData =
          needsSignIn(error) ||
          isSessionEvicted(error) ||
          (error instanceof ApiError && error.code === 'account_changed');
        if (needsSignIn(error)) router.replace('/login');
        else if (
          opts.toast !== false &&
          !isSessionEvicted(error) &&
          !trialEnded(error) &&
          !(error instanceof ApiError && error.code === 'not_found')
        ) {
          toastError(error, 'โหลดข้อมูลบางส่วนไม่สำเร็จ ลองโหลดหน้าใหม่');
        }
        setState((s) => ({ data: dropData ? null : s.data, error, loading: false }));
      },
    );
    return () => {
      alive = false;
      clearTimeout(watchdog);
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
/** True when any /api/kru/* request returned 401 session_evicted (#50). */
let meSessionEvicted = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

onKruSessionEvicted(() => {
  meSessionEvicted = true;
  meFailed = false;
  meSignedOut = true;
  me = null;
  setKruExpectedUser(null);
  markLiffSignedOut();
  emit();
});

export function clearKruSessionEvicted() {
  if (!meSessionEvicted) return;
  meSessionEvicted = false;
  emit();
}

export function useKruSessionEvicted(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => meSessionEvicted,
    () => false,
  );
}

/** The learner as last loaded (for building a save from the newest data). */
export function getKruMe(): KruMeResponse | null {
  return me;
}

/** Bumped by every load and every direct set: only the latest one may publish the learner. */
let meGen = 0;

function applyKruMe(value: KruMeResponse | null) {
  // Another learner (or none): their saved list is not this one's.
  if ((me?.user.id ?? null) !== (value?.user.id ?? null)) resetSaved();
  me = value;
  setKruExpectedUser(value?.user.id ?? null);
  rememberOwner(value?.user.id ?? null);
  emit();
}

const OWNER_KEY = 'br-last-owner';

// Calls a page started before `me` answered (Home): kept for a moment and handed to the page when
// it asks for the same learner, so the page does not start them again after /me.
const early = new Map<string, { owner: string; at: number; promise: Promise<unknown> }>();
const EARLY_MAX_AGE_MS = 15_000;
/** Starts `load` now for `owner` (a guess from this device) unless it is already running. */
export function startEarly(key: string, owner: string, load: () => Promise<unknown>) {
  const hit = early.get(key);
  if (hit && hit.owner === owner && Date.now() - hit.at < EARLY_MAX_AGE_MS) return;
  const promise = load();
  promise.catch(() => undefined); // an answer nobody asked for is not an error
  early.set(key, { owner, at: Date.now(), promise });
}
/** The call started early for this learner, once; else a fresh one. */
export function takeEarly<T>(key: string, owner: string, load: () => Promise<T>): Promise<T> {
  const hit = early.get(key);
  early.delete(key);
  if (hit && hit.owner === owner && Date.now() - hit.at < EARLY_MAX_AGE_MS) return hit.promise as Promise<T>;
  return load();
}
/** The learner this device showed last, kept so a page can start its own calls while `me` loads. */
function rememberOwner(id: string | null) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (id) localStorage.setItem(OWNER_KEY, id);
    else localStorage.removeItem(OWNER_KEY);
  } catch {
    /* storage blocked: no head start, nothing else */
  }
}
export function rememberedOwner(): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

export function setKruMe(value: KruMeResponse | null) {
  meGen += 1;
  if (value) {
    meSignedOut = false;
    meSessionEvicted = false;
  }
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
  meSessionEvicted = false;
  setKruMe(null);
}

// Another tab may have signed out or in as someone else: a tab coming back to the front reloads the
// learner, so the cached profile is not shown for an account that is no longer the session's.
if (
  typeof document !== 'undefined' &&
  typeof document.addEventListener === 'function' &&
  typeof window !== 'undefined' &&
  typeof window.addEventListener === 'function'
) {
  const revalidate = () => {
    if (document.visibilityState !== 'visible') return;
    const onKru = window.location?.pathname?.startsWith('/kru');
    if (me || (meSignedOut && onKru && !meSessionEvicted)) refreshKruMe().catch(() => undefined);
  };
  document.addEventListener('visibilitychange', revalidate);
  window.addEventListener('focus', revalidate);
}

// A failed load of the learner tries again by itself (4 s, 8 s ... at most 30 s apart) until it works:
// the phone app has no 'online' event, so without this a spinner could stay for ever after the
// network came back.
let meRetryTimer: ReturnType<typeof setTimeout> | null = null;
let meRetryCount = 0;
function scheduleMeRetry() {
  if (meRetryTimer) return;
  const wait = Math.min(30_000, 4_000 * 2 ** meRetryCount);
  meRetryCount += 1;
  meRetryTimer = setTimeout(() => {
    meRetryTimer = null;
    if (meFailed && !meLoading) refreshKruMe().catch(() => undefined);
  }, wait);
}

// The phone app coming back to the front (hours later, or after the network returned): load the
// learner again when the last load failed, or refresh the one shown, as a browser tab does.
if (typeof AppState?.addEventListener === 'function') {
  AppState.addEventListener('change', (state) => {
    if (state !== 'active') return;
    if ((meFailed || me) && !meLoading) refreshKruMe().catch(() => undefined);
    if (catalogState.failed && !catalogLoading) void refreshKruCatalog();
  });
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
        meRetryCount = 0;
        meSignedOut = false;
        meSessionEvicted = false;
        applyKruMe(value);
      },
      (e) => {
        if (gen !== meGen) throw e;
        // Only a sign-in rejection ends the learner shown. A failed refresh (offline, a server
        // error) keeps the learner already known; the page offers a retry (useKruMeFailed), and the
        // load runs again when the connection comes back.
        if (isSessionEvicted(e)) {
          meFailed = false;
          meSignedOut = true;
          meSessionEvicted = true;
          applyKruMe(null);
        } else if (needsSignIn(e)) {
          meFailed = false;
          meSignedOut = true;
          applyKruMe(null);
        } else {
          meFailed = true;
          emit();
          scheduleMeRetry();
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

// Back online after a failed load: load the learner (and catalog) again.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('online', () => {
    if (meFailed && !meLoading) refreshKruMe().catch(() => undefined);
    if (catalogState.failed && !catalogLoading) void refreshKruCatalog();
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
export function useKruMe(opts: { redirect?: boolean; requireProfile?: boolean; enabled?: boolean } = { redirect: true, requireProfile: true, enabled: true }) {
  const enabled = opts.enabled !== false;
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
  const evicted = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => meSessionEvicted,
    () => false,
  );
  const liffPending = useLiffAutoLoginPending();
  useEffect(() => {
    if (!enabled || me || meLoading) return;
    refreshKruMe().catch(() => undefined);
  }, [enabled, opts.redirect]);
  // Any load refused for sign-in (also a later refresh or a retry) ends at log-in; public pages
  // (redirect: false) stay open, and other failures keep the retry banner (useKruMeFailed).
  // Wait for any in-flight refresh or LIFF auto-login to settle before redirecting on stale meSignedOut.
  // When session_evicted, stay put so KruPage can show the #50 signed-out Popup.
  useEffect(() => {
    if (!enabled || !signedOut || evicted || value || liffPending || opts.redirect === false) return;
    if (meLoading) {
      let alive = true;
      void meLoading.then(
        () => undefined,
        () => {
          if (alive && meSignedOut && !meSessionEvicted && !me && !isLiffAutoLoginPending()) router.replace('/login');
        },
      );
      return () => {
        alive = false;
      };
    }
    router.replace('/login');
  }, [enabled, signedOut, evicted, value, liffPending, opts.redirect]);
  useEffect(() => {
    if (enabled && value && !value.profile && opts.requireProfile !== false) router.replace('/register?step=1');
  }, [enabled, value, opts.requireProfile]);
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
  // While the learner loads, the one this device showed last starts the page's calls at once (in
  // parallel with /me instead of after it). Every call names its owner (X-Kru-User): if the session
  // is another learner's the Worker answers 409 account_changed and the page loads again for the
  // right one, so a wrong guess never shows or saves anything for the wrong account.
  const [guess] = useState(rememberedOwner);
  const owner = current?.user.id ?? (meSignedOut || meFailed ? null : guess);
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

// Dynamic catalog (GET /api/kru/catalog) with graceful fallback to bundled KRU_CATALOG so
// first-paint and offline usage never break.
interface KruCatalogState {
  catalog: KruCatalog;
  source: 'r2' | 'bundled';
  version?: string;
  updatedAt?: string;
  totalQuestions?: number;
  flashcardCount?: number;
  lessonCount?: number;
  loading: boolean;
  loaded: boolean;
  failed: boolean;
}

const DEFAULT_CATALOG_STATE: KruCatalogState = {
  catalog: KRU_CATALOG,
  source: 'bundled',
  loading: false,
  loaded: false,
  failed: false,
};

let catalogState: KruCatalogState = DEFAULT_CATALOG_STATE;
let catalogLoading: Promise<void> | null = null;
let catalogRetryAfter = 0;
const CATALOG_RETRY_COOLDOWN_MS = 10_000;
const catalogListeners = new Set<() => void>();
const emitCatalog = () => catalogListeners.forEach((l) => l());

export function refreshKruCatalog(): Promise<void> {
  if (catalogLoading) return catalogLoading;
  catalogState = { ...catalogState, loading: true };
  emitCatalog();
  const loading = kruApi
    .catalog()
    .then(
      (res) => {
        const valid =
          res?.catalog &&
          Array.isArray(res.catalog.parts) &&
          res.catalog.parts.length > 0 &&
          Array.isArray(res.catalog.sets);
        if (valid) {
          catalogRetryAfter = 0;
          catalogState = {
            catalog: res.catalog,
            source: res.source === 'r2' ? 'r2' : 'bundled',
            version: res.version,
            updatedAt: res.updatedAt,
            totalQuestions: res.totalQuestions,
            flashcardCount: res.flashcardCount,
            lessonCount: res.lessonCount,
            loading: false,
            loaded: true,
            failed: false,
          };
        } else {
          catalogRetryAfter = Date.now() + CATALOG_RETRY_COOLDOWN_MS;
          catalogState = { ...catalogState, loading: false, loaded: false, failed: true };
        }
        emitCatalog();
      },
      () => {
        // Keep static KRU_CATALOG (or last valid catalog), mark failed so UI/mounts can retry.
        catalogRetryAfter = Date.now() + CATALOG_RETRY_COOLDOWN_MS;
        catalogState = { ...catalogState, loading: false, loaded: false, failed: true };
        emitCatalog();
      },
    )
    .finally(() => {
      if (catalogLoading === loading) catalogLoading = null;
    });
  catalogLoading = loading;
  return loading;
}

/** Shared dynamic Kru catalog hook; always returns a usable catalog (bundled fallback). */
export function useKruCatalog() {
  const state = useSyncExternalStore(
    (l) => {
      catalogListeners.add(l);
      return () => catalogListeners.delete(l);
    },
    () => catalogState,
    () => DEFAULT_CATALOG_STATE,
  );
  useEffect(() => {
    if (!catalogState.loaded && !catalogLoading && Date.now() >= catalogRetryAfter) {
      void refreshKruCatalog();
    }
  }, []);
  const reload = useCallback(() => {
    catalogRetryAfter = 0;
    void refreshKruCatalog();
  }, []);
  return { ...state, reload };
}
