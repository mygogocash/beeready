/**
 * LIFF on web. Imported by the root layout; importing this module starts liff.init() immediately
 * (module evaluation happens before React renders or Expo Router touches history).
 *
 * Uses the pluggable LIFF SDK (@line/liff/core + the few APIs we call) to keep the bundle small.
 */
import liff from '@line/liff/core';
import GetAccessToken from '@line/liff/get-access-token';
import GetDecodedIDToken from '@line/liff/get-decoded-id-token';
import GetIDToken from '@line/liff/get-id-token';
import GetOS from '@line/liff/get-os';
import IsInClient from '@line/liff/is-in-client';
import IsLoggedIn from '@line/liff/is-logged-in';

import { getLiffId } from './config';
import type { LiffStatus, LiffTokens } from './liff.types';

export type { LiffStatus, LiffTokens } from './liff.types';

liff.use(new IsInClient());
liff.use(new IsLoggedIn());
liff.use(new GetIDToken());
liff.use(new GetDecodedIDToken());
liff.use(new GetAccessToken());
liff.use(new GetOS());

const isBrowser = typeof window !== 'undefined';

/**
 * The URL exactly as the browser loaded it. LIFF reads `liff.state` from location.search and the
 * in-LINE tokens from location.hash *asynchronously* inside liff.init(), so we keep a copy for
 * diagnostics and to detect a pending deep-link redirect.
 */
export const bootUrl = isBrowser ? window.location.href : '';
const bootParams = isBrowser ? new URLSearchParams(window.location.search) : new URLSearchParams();
/** liff.state present => liff.init() will location.replace() to the deep-link path and never resolve. */
export const isLiffRedirect = bootParams.has('liff.state');
if (isBrowser) {
  // Exposed for the e2e probe (tools/probe-url.mjs) and for on-device debugging.
  (window as unknown as { __BEE_LIFF_BOOT__?: unknown }).__BEE_LIFF_BOOT__ = {
    href: window.location.href,
    t: performance.now(),
  };
}

let status: LiffStatus = { state: 'disabled' };
const listeners = new Set<() => void>();

function setStatus(next: LiffStatus) {
  status = next;
  listeners.forEach((l) => l());
}

let started = false;
export const liffStartedAt = isBrowser ? performance.now() : 0;
export let liffReadyAt: number | undefined;

/** Idempotent: call once from the root layout module. */
export function startLiff(): void {
  if (!isBrowser || started) return;
  started = true;
  const liffId = getLiffId();
  if (!liffId) {
    setStatus({ state: 'disabled' });
    return;
  }
  setStatus({ state: 'pending', redirecting: isLiffRedirect });
  liff
    .init({ liffId })
    .then(() => {
      liffReadyAt = performance.now();
      performance.mark('bee:liff-ready');
      setStatus({
        state: 'ready',
        inClient: liff.isInClient(),
        loggedIn: liff.isLoggedIn(),
        os: liff.getOS(),
      });
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      console.error('[liff] init failed', err);
      setStatus({ state: 'error', message });
    });
}

export function getLiffStatus(): LiffStatus {
  return status;
}

const SERVER_STATUS: LiffStatus = { state: 'disabled' };
export function getServerLiffStatus(): LiffStatus {
  return SERVER_STATUS;
}

export function subscribeLiff(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Tokens for Better Auth's idToken sign-in. Only valid inside the LINE app after init. */
export function getLiffTokens(): LiffTokens | null {
  if (status.state !== 'ready' || !status.loggedIn) return null;
  const idToken = liff.getIDToken();
  const accessToken = liff.getAccessToken();
  if (!idToken || !accessToken) return null;
  const decoded = liff.getDecodedIDToken() as { nonce?: string } | null;
  return { idToken, accessToken, nonce: decoded?.nonce };
}
