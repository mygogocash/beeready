// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';

// react-native ships Flow source that bun cannot parse; transitive imports only need Platform.OS.
mock.module('react-native', () => ({ Platform: { OS: 'ios' }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }));

/**
 * Simulates React Native's Hermes runtime, where `globalThis.window === globalThis`
 * so `typeof window !== 'undefined'` is TRUE, yet DOM APIs (`addEventListener`,
 * `removeEventListener`, `location`, `localStorage`, `document`) are all undefined.
 */
describe('native Hermes runtime compatibility', () => {
  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, PropertyDescriptor | undefined> = {};
  const keys = ['window', 'document', 'localStorage', 'sessionStorage', 'location', 'addEventListener', 'removeEventListener', '__BEE_CONFIG__'];
  let savedLiffEnv: string | undefined;

  beforeEach(() => {
    savedLiffEnv = process.env.EXPO_PUBLIC_LIFF_ID;
    delete process.env.EXPO_PUBLIC_LIFF_ID;
    for (const k of keys) {
      saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    }
    for (const k of keys) {
      if (k === 'window') continue;
      Object.defineProperty(globalThis, k, {
        value: undefined,
        configurable: true,
        writable: true,
      });
    }
    Object.defineProperty(globalThis, 'window', {
      value: globalThis,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (savedLiffEnv === undefined) delete process.env.EXPO_PUBLIC_LIFF_ID;
    else process.env.EXPO_PUBLIC_LIFF_ID = savedLiffEnv;
    for (const k of keys) {
      if (saved[k]) Object.defineProperty(globalThis, k, saved[k]!);
      else delete g[k];
    }
  });

  test('consent helpers do not throw when window lacks DOM methods', async () => {
    const consent = await import('./consent');
    expect(() => consent.getConsent()).not.toThrow();
    expect(() => consent.refreshConsent()).not.toThrow();
    expect(() => consent.setConsent('essential')).not.toThrow();
    expect(consent.getConsent()?.choice).toBe('essential');
  });

  test('config helpers do not throw when window.location is undefined', async () => {
    const config = await import('./config');
    expect(() => config.getLiffId()).not.toThrow();
    expect(config.getLiffId()).toBeUndefined();
    expect(() => config.getApiOrigin()).not.toThrow();
    expect(typeof config.getApiOrigin()).toBe('string');
  });

  test('ref helpers do not throw when window.location and localStorage are undefined', async () => {
    const ref = await import('./ref');
    expect(() => ref.captureRef()).not.toThrow();
    expect(() => ref.storedRef()).not.toThrow();
    expect(ref.storedRef()).toBeNull();
  });

  test('store.startSync does not throw when window lacks addEventListener and document is undefined', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ user: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;
    try {
      const store = await import('./store');
      expect(() => store.startSync()).not.toThrow();
      await store.sync();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('brand logos use bundled WebP fallback on native ios (not relative web SVG URIs)', async () => {
    const { pick } = await import('../components/bee/pick');
    expect(pick({ uri: '/brand/BeeReady-Color.svg' }, 'bundled-webp')).toBe('bundled-webp');

    const appRoot = join(import.meta.dir, '..', '..');
    for (const file of ['BeeReady-Color.webp', 'BeeReady-White.webp']) {
      const buf = readFileSync(join(appRoot, 'assets', 'brand', file));
      expect(buf.length).toBeGreaterThan(1000);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WEBP');
    }

    for (const rel of ['src/components/bee/art.tsx', 'src/app/kru/receipt.tsx']) {
      const src = readFileSync(join(appRoot, rel), 'utf8');
      expect(src).not.toMatch(/<Image\s+source=\{\{\s*uri:\s*['"]\/brand\//);
    }
  });
});
