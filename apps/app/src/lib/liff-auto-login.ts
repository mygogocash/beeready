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
const stateListeners = new Set<() => void>();

function setAutoState(next: LiffAutoLoginState) {
  if (autoState === next) return;
  autoState = next;
  stateListeners.forEach((l) => l());
}

export function markLiffSignedOut(): void {
  markSignedOutFlag();
  setAutoState('idle');
}

export function clearLiffSignedOut(): void {
  clearSignedOutFlag();
  attempted = false;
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
  const target = current?.profile ? '/kru' : '/kru/register?step=1';
  if (pathname === '/kru/login' || pathname === '/kru/login/' || pathname === '/kru/phone-auth' || pathname === '/kru/phone-auth/') {
    router.replace(target);
  } else if ((pathname === '/kru/register' || pathname === '/kru/register/') && current?.profile) {
    router.replace('/kru');
  }
}

/**
 * Mounted inside `KruLayout` on web. When opened inside LINE MINI App / LIFF with an active LINE
 * session (and the user has not explicitly signed out in this tab), silently exchanges the LIFF
 * ID token for a BeeReady session via `POST /api/auth/line/liff`.
 */
export function useLiffAutoLogin(): void {
  const liff = useLiffStatus();

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (isLiffSignedOut()) {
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
    setAutoState('pending');

    let cancelled = false;
    void (async () => {
      try {
        const existing = await kruMeReady();
        if (cancelled) return;
        if (existing) {
          setAutoState('done');
          redirectAfterAutoLogin();
          return;
        }
        const tokens = getLiffTokens();
        if (!tokens?.idToken) {
          setAutoState('failed');
          return;
        }
        await kruApi.signInLineLiff(tokens.idToken, tokens.nonce);
        kruSignedIn();
        await refreshKruMe().catch(() => undefined);
        if (cancelled) return;
        setAutoState('done');
        redirectAfterAutoLogin();
      } catch {
        if (!cancelled) setAutoState('failed');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [liff]);
}
