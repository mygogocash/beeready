import { router } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { kruApi } from './kru-api';
import { getKruMe, kruMeReady, kruSignedIn, refreshKruMe } from './kru-hooks';
import { getLiffTokens } from './liff';
import {
  clearLiffSignedOut as clearSignedOutFlag,
  isLiffSignedOut,
  LIFF_SIGNED_OUT_KEY,
  markLiffSignedOut as markSignedOutFlag,
  matchesLiffClient,
} from './liff-client-detect';
import { useLiffStatus } from './use-liff';

export { isLiffSignedOut, LIFF_SIGNED_OUT_KEY, matchesLiffClient };

export type LiffAutoLoginState = 'idle' | 'pending' | 'done' | 'failed';

let autoState: LiffAutoLoginState = 'idle';
let attempted = false;
let autoLoginEpoch = 0;
let explicitAuthActive = false;
const stateListeners = new Set<() => void>();

function setAutoState(next: LiffAutoLoginState) {
  if (autoState === next) return;
  autoState = next;
  stateListeners.forEach((l) => l());
}

export function markLiffSignedOut(): void {
  autoLoginEpoch += 1;
  markSignedOutFlag();
  setAutoState('idle');
}

export function clearLiffSignedOut(): void {
  clearSignedOutFlag();
  explicitAuthActive = false;
  attempted = false;
}

/**
 * Cancels any in-flight or queued LIFF auto-login when the user starts an explicit sign-in or
 * registration flow, so auto-login cannot race and overwrite the account they selected.
 */
export function cancelLiffAutoLogin(): void {
  autoLoginEpoch += 1;
  explicitAuthActive = true;
  setAutoState('idle');
}

export function isLiffAutoLoginPending(): boolean {
  return autoState === 'pending';
}

function subscribe(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => stateListeners.delete(listener);
}

export function useLiffAutoLoginState(): LiffAutoLoginState {
  return useSyncExternalStore(subscribe, () => autoState, () => 'idle');
}

export function useLiffAutoLoginPending(): boolean {
  return useLiffAutoLoginState() === 'pending';
}

function redirectAfterAutoLogin() {
  if (typeof window === 'undefined') return;
  const pathname = window.location?.pathname ?? '';
  const current = getKruMe();
  // Route to registration ONLY when the learner loaded and definitively lacks a profile.
  // If `current` is null (e.g. transient network failure), land on /kru so MeRetry can recover.
  const target = current && !current.profile ? '/register?step=1' : '/kru';
  if (
    pathname === '/login' ||
    pathname === '/login/' ||
    pathname === '/phone-auth' ||
    pathname === '/phone-auth/' ||
    pathname === '/kru/login' ||
    pathname === '/kru/login/' ||
    pathname === '/kru/phone-auth' ||
    pathname === '/kru/phone-auth/'
  ) {
    router.replace(target);
  } else if ((pathname === '/register' || pathname === '/register/' || pathname === '/kru/register' || pathname === '/kru/register/') && current?.profile) {
    router.replace('/kru');
  }
}

/**
 * Mounted inside `KruLayout` on web. When opened inside LINE MINI App / LIFF with an active LINE
 * session (and the user has not explicitly signed out in this tab or been evicted), silently
 * exchanges the LIFF ID token for a BeeReady session via `POST /api/auth/line/liff`.
 */
export function useLiffAutoLogin(): void {
  const liff = useLiffStatus();

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (isLiffSignedOut() || explicitAuthActive) {
      setAutoState('idle');
      return;
    }
    if (liff.state === 'pending') {
      setAutoState('pending');
      return;
    }
    if (liff.state === 'error') {
      setAutoState('failed');
      return;
    }
    if (liff.state !== 'ready' || !liff.inClient || !liff.loggedIn) {
      setAutoState('idle');
      return;
    }
    if (attempted) return;
    attempted = true;
    const epoch = autoLoginEpoch;
    setAutoState('pending');

    let cancelled = false;
    let settled = false;
    const aborted = () => cancelled || epoch !== autoLoginEpoch || explicitAuthActive || isLiffSignedOut();

    void (async () => {
      try {
        const existing = await kruMeReady();
        if (aborted()) return;
        if (existing) {
          settled = true;
          setAutoState('done');
          redirectAfterAutoLogin();
          return;
        }
        const tokens = getLiffTokens();
        if (!tokens?.idToken) {
          settled = true;
          setAutoState('failed');
          return;
        }
        if (aborted()) return;
        await kruApi.signInLineLiff(tokens.idToken, tokens.nonce);
        if (aborted()) return;
        kruSignedIn();
        await refreshKruMe().catch(() => undefined);
        if (aborted()) return;
        settled = true;
        setAutoState('done');
        redirectAfterAutoLogin();
      } catch {
        if (!aborted()) {
          settled = true;
          setAutoState('failed');
        }
      }
    })();

    return () => {
      cancelled = true;
      if (!settled) {
        attempted = false;
        setAutoState('idle');
      }
    };
  }, [liff]);
}
