import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { kruApi } from './kru-api';
import { getKruMe, kruMeReady, kruSignedIn, refreshKruMe } from './kru-hooks';
import {
  cancelLiffAutoLogin,
  claimAutoLoginAttempt,
  clearLiffSignedOut,
  getAutoLoginEpoch,
  isExplicitAuthActive,
  isLikelyLiffClient,
  isLiffAutoLoginPending,
  isLiffSignedOut,
  LIFF_SIGNED_OUT_KEY,
  loadLiff,
  markLiffSignedOut,
  matchesLiffClient,
  releaseAutoLoginAttempt,
  setAutoState,
  useLiffAutoLoginPending,
  useLiffAutoLoginState,
  type LiffAutoLoginState,
} from './liff-state';
import { useLiffStatus } from './use-liff';

export {
  cancelLiffAutoLogin,
  clearLiffSignedOut,
  isLiffAutoLoginPending,
  isLiffSignedOut,
  LIFF_SIGNED_OUT_KEY,
  markLiffSignedOut,
  matchesLiffClient,
  useLiffAutoLoginPending,
  useLiffAutoLoginState,
  type LiffAutoLoginState,
};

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
    if (Platform.OS !== 'web' || !isLikelyLiffClient()) return;
    if (isLiffSignedOut() || isExplicitAuthActive()) {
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
    if (!claimAutoLoginAttempt()) return;
    const epoch = getAutoLoginEpoch();
    setAutoState('pending');

    let cancelled = false;
    let settled = false;
    const aborted = () => cancelled || epoch !== getAutoLoginEpoch() || isExplicitAuthActive() || isLiffSignedOut();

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
        const { getLiffTokens } = await loadLiff();
        if (aborted()) return;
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
        releaseAutoLoginAttempt();
        setAutoState('idle');
      }
    };
  }, [liff]);
}
