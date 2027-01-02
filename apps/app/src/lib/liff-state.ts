import { useSyncExternalStore } from 'react';

import {
  clearLiffSignedOut as clearSignedOutFlag,
  isLikelyLiffClient,
  isLiffSignedOut,
  LIFF_SIGNED_OUT_KEY,
  markLiffSignedOut as markSignedOutFlag,
  matchesLiffClient,
} from './liff-client-detect';

/**
 * Zero-@line/liff state module for LIFF auto-login coordination. Safe to import on regular web
 * browsers and native without pulling `@line/liff/*` into the bundle.
 */
export { isLikelyLiffClient, isLiffSignedOut, LIFF_SIGNED_OUT_KEY, matchesLiffClient };

export type LiffAutoLoginState = 'idle' | 'pending' | 'done' | 'failed';

let autoState: LiffAutoLoginState = 'idle';
let attempted = false;
let autoLoginEpoch = 0;
let explicitAuthActive = false;
const stateListeners = new Set<() => void>();

export function setAutoState(next: LiffAutoLoginState): void {
  if (autoState === next) return;
  autoState = next;
  stateListeners.forEach((l) => l());
}

export function getAutoLoginEpoch(): number {
  return autoLoginEpoch;
}

export function isExplicitAuthActive(): boolean {
  return explicitAuthActive;
}

export function claimAutoLoginAttempt(): boolean {
  if (attempted) return false;
  attempted = true;
  return true;
}

export function releaseAutoLoginAttempt(): void {
  attempted = false;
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

let liffModulePromise: Promise<typeof import('./liff')> | null = null;

/** Lazily loads `./liff` only inside a LIFF client (never downloads `@line/liff` in regular browsers). */
export function loadLiff(): Promise<typeof import('./liff')> {
  if (!liffModulePromise) {
    liffModulePromise = import('./liff');
  }
  return liffModulePromise;
}
