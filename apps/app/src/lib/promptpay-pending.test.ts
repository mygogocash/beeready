import { afterEach, describe, expect, it } from 'vitest';

import { PENDING_MS, QR_MS, clearPendingPromptPay, pendingPromptPay, qrEndsAt } from './promptpay-pending';

const realCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
afterEach(() => {
  if (realCrypto) Object.defineProperty(globalThis, 'crypto', realCrypto);
});

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe('pendingPromptPay', () => {
  it('gives the same key back after a refresh', () => {
    const s = memory();
    const a = pendingPromptPay('u1', 'month', 45, 1000, s);
    expect(pendingPromptPay('u1', 'month', 45, 2000, s)).toEqual(a);
  });

  it('starts again for another account, plan or price, when old, and after clearing', () => {
    const s = memory();
    const a = pendingPromptPay('u1', 'month', 45, 1000, s).key;
    expect(pendingPromptPay('u2', 'month', 45, 1000, s).key).not.toBe(a);
    const b = pendingPromptPay('u1', 'month', 45, 1000, s).key;
    expect(pendingPromptPay('u1', 'year', 45, 1000, s).key).not.toBe(b);
    const c = pendingPromptPay('u1', 'month', 45, 1000, s).key;
    expect(pendingPromptPay('u1', 'month', 49, 1000, s).key).not.toBe(c);
    const d = pendingPromptPay('u1', 'month', 45, 1000, s).key;
    const e = pendingPromptPay('u1', 'month', 45, 1000 + PENDING_MS, s).key;
    expect(e).not.toBe(d);
    clearPendingPromptPay(s);
    expect(pendingPromptPay('u1', 'month', 45, 1000 + PENDING_MS, s).key).not.toBe(e);
  });

  it('works with a broken or missing store', () => {
    const s = memory();
    s.setItem('bee.promptpay.pending', '{bad');
    expect(pendingPromptPay('u1', 'month', 45, 1000, s).key).toBeTruthy();
    expect(pendingPromptPay('u1', 'month', 45, 1000, null).key).toBeTruthy();
  });

  it('falls back to a v4 UUID when crypto.randomUUID is unavailable', () => {
    const uuidV4Re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
    expect(pendingPromptPay('u1', 'month', 45, 1000, memory()).key).toMatch(uuidV4Re);
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    expect(pendingPromptPay('u1', 'month', 45, 1000, memory()).key).toMatch(uuidV4Re);
  });
});

describe('qrEndsAt', () => {
  it('keeps the time left after a refresh, then gives a full round for the same payment', () => {
    const s = memory();
    const key = pendingPromptPay('u1', 'month', 45, 1000, s).key;
    expect(qrEndsAt(1000, s)).toBe(1000 + QR_MS);
    expect(qrEndsAt(61_000, s)).toBe(1000 + QR_MS);
    expect(qrEndsAt(1000 + QR_MS, s)).toBe(1000 + 2 * QR_MS);
    expect(pendingPromptPay('u1', 'month', 45, 1000 + QR_MS, s).key).toBe(key);
  });

  it('works without a store', () => {
    expect(qrEndsAt(1000, null)).toBe(1000 + QR_MS);
  });
});
