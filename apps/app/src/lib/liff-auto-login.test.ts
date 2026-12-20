// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { beforeEach, describe, expect, it } from 'bun:test';

import {
  clearLiffSignedOut,
  isLiffSignedOut,
  LIFF_SIGNED_OUT_KEY,
  markLiffSignedOut,
  matchesLiffClient,
} from './liff-client-detect';

describe('liff-auto-login helpers', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
  });

  it('persists and clears the explicit sign-out flag in sessionStorage', () => {
    expect(isLiffSignedOut()).toBe(false);
    markLiffSignedOut();
    expect(store.get(LIFF_SIGNED_OUT_KEY)).toBe('1');
    expect(isLiffSignedOut()).toBe(true);
    clearLiffSignedOut();
    expect(isLiffSignedOut()).toBe(false);
  });

  it('detects LINE MINI App / LIFF clients accurately without matching regular browsers', () => {
    expect(matchesLiffClient({ userAgent: 'Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36' })).toBe(false);
    expect(matchesLiffClient({ userAgent: 'Mozilla/5.0 Line/14.12.0' })).toBe(false);
    expect(matchesLiffClient({ userAgent: 'Mozilla/5.0 Line/14.12.0 LIFF' })).toBe(true);
    expect(matchesLiffClient({ userAgent: 'Mozilla/5.0 Line/14.12.0', hash: '#access_token=abc' })).toBe(true);
    expect(matchesLiffClient({ search: '?liff.state=%2Fkru' })).toBe(true);
    expect(matchesLiffClient({ storedInClient: true })).toBe(true);
  });
});
