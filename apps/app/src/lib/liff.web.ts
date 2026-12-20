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
import OpenWindow from '@line/liff/open-window';

import { getLiffId } from './config';
import { isLikelyLiffClient } from './liff-client-detect';
import type { LiffStatus, LiffTokens } from './liff.types';

export { isLikelyLiffClient };
export type { LiffStatus, LiffTokens } from './liff.types';

liff.use(new IsInClient());
liff.use(new IsLoggedIn());
liff.use(new GetIDToken());
liff.use(new GetDecodedIDToken());
liff.use(new GetAccessToken());
liff.use(new GetOS());
liff.use(new OpenWindow());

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
  if (!liffId || !isLikelyLiffClient()) {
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

/** Returns true only after liff.init() completes inside the LINE in-app browser. */
export function isInsideLineClient(): boolean {
  return status.state === 'ready' && status.inClient;
}

/** Validates an http(s) URL (allowing single-slash same-origin paths). Returns null if unsafe or invalid. */
function toSafeHttpUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const isSameOriginPath = trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\');
    const parsed = isSameOriginPath
      ? new URL(trimmed, isBrowser ? window.location.origin : undefined)
      : new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Opens an http(s) URL in the external system browser when inside LINE, or a new tab in regular browsers.
 * Rejects non-http(s) schemes such as `javascript:` or `data:`.
 */
export function openExternalUrl(url: string): void {
  if (!isBrowser) return;
  const safeUrl = toSafeHttpUrl(url);
  if (!safeUrl) {
    console.warn('[liff] refused to open unsafe URL');
    return;
  }
  if (isInsideLineClient()) {
    liff.openWindow({ url: safeUrl, external: true });
    return;
  }
  window.open(safeUrl, '_blank', 'noopener,noreferrer');
}

/** Tokens for backend LIFF ID-token sign-in. Only valid inside the LINE app after init. */
export function getLiffTokens(): LiffTokens | null {
  if (status.state !== 'ready' || !status.loggedIn) return null;
  const idToken = liff.getIDToken();
  if (!idToken) return null;
  const accessToken = liff.getAccessToken() ?? '';
  const decoded = liff.getDecodedIDToken() as { nonce?: string } | null;
  return { idToken, accessToken, nonce: decoded?.nonce };
}
