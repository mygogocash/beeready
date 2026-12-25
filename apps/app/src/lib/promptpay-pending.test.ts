import { describe, expect, it } from 'vitest';

import { PENDING_MS, clearPendingPromptPay, pendingPromptPay, savePayEmail, savedPayEmail } from './promptpay-pending';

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
});

describe('pay e-mail', () => {
  it('is kept per account', () => {
    const s = memory();
    savePayEmail('u1', 'a@b.co', s);
    expect(savedPayEmail('u1', s)).toBe('a@b.co');
    expect(savedPayEmail('u2', s)).toBe('');
  });
});
