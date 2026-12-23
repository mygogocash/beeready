// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { afterEach, describe, expect, it } from 'bun:test';

import { randomHex } from './random-hex';

const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
afterEach(() => {
  if (real) Object.defineProperty(globalThis, 'crypto', real);
});

describe('randomHex', () => {
  it('makes hex of the right length', () => {
    expect(randomHex(16)).toMatch(/^[0-9a-f]{32}$/);
  });
  it('still works when the engine has no crypto.getRandomValues', () => {
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
    expect(randomHex(16)).toMatch(/^[0-9a-f]{32}$/);
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    expect(randomHex(8)).toMatch(/^[0-9a-f]{16}$/);
  });
});
