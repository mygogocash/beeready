// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { afterEach, describe, expect, it } from 'bun:test';

import { randomHex, secureRandomHex } from './random-hex';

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

describe('secureRandomHex', () => {
  it('makes lowercase hex of the right length using crypto.getRandomValues', () => {
    const a = secureRandomHex(32);
    const b = secureRandomHex(32);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });
  it('throws when globalThis.crypto.getRandomValues is unavailable', () => {
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
    expect(() => secureRandomHex(32)).toThrow();
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    expect(() => secureRandomHex(32)).toThrow();
  });
});
