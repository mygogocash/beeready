// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { expect, mock, test } from 'bun:test';

mock.module('react-native', () => ({ Platform: { OS: 'ios' }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }));

test('a read ends as a failed load even when fetch ignores abort', async () => {
  const origFetch = globalThis.fetch;
  // A stack that never answers and never honours the abort signal.
  globalThis.fetch = (() => new Promise(() => undefined)) as unknown as typeof fetch;
  const realSetTimeout = globalThis.setTimeout;
  // Run every timer at once, so the 20 s deadline passes in a moment.
  globalThis.setTimeout = ((fn: () => void) => realSetTimeout(fn, 1)) as unknown as typeof setTimeout;
  try {
    const { kruApi } = await import('./kru-api');
    const err = await kruApi.analysis().then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('AbortError');
  } finally {
    globalThis.fetch = origFetch;
    globalThis.setTimeout = realSetTimeout;
  }
});
