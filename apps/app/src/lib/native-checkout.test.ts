// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { beforeAll, describe, expect, mock, test } from 'bun:test';
import type { PaymentRow } from '@beeready/shared';

// react-native ships Flow source that bun cannot parse; the module only needs Platform.OS.
mock.module('react-native', () => ({ Platform: { OS: 'ios' }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }));

let mod: typeof import('./native-checkout');
beforeAll(async () => {
  mod = await import('./native-checkout');
});

const row = (over: Partial<PaymentRow> = {}): PaymentRow => ({
  id: 'pay_123',
  receiptNo: 'BR-2569-000123',
  plan: 'year',
  amount: 1490,
  method: 'promptpay',
  paidAt: Date.UTC(2026, 4, 10, 5, 30),
  startsAt: Date.UTC(2026, 4, 10, 5, 30),
  expiresAt: Date.UTC(2027, 4, 10, 5, 30),
  refunded: false,
  ...over,
});

describe('isNativeCompanionMode', () => {
  test('web is not companion; ios/android are', () => {
    expect(mod.isNativeCompanionMode('web')).toBe(false);
    expect(mod.isNativeCompanionMode('ios')).toBe(true);
    expect(mod.isNativeCompanionMode('android')).toBe(true);
  });
  test('defaults to Platform.OS', () => {
    expect(mod.isNativeCompanionMode()).toBe(true);
  });
});

describe('startCheckout', () => {
  test('web navigates to the checkout', () => {
    const nav = mock((_: string) => undefined);
    expect(mod.startCheckout('year', nav, 'web')).toBe('checkout');
    expect(nav).toHaveBeenCalledTimes(1);
    expect(nav).toHaveBeenCalledWith('/kru/checkout?plan=year');
  });
  test('ios and android never navigate', () => {
    for (const os of ['ios', 'android']) {
      const nav = mock((_: string) => undefined);
      expect(mod.startCheckout('month', nav, os)).toBe('companion');
      expect(nav).not.toHaveBeenCalled();
    }
  });
  test('companion label is plain text, not a URL', () => {
    expect(mod.COMPANION_SITE_LABEL).toBe('beeready.ing');
    expect(mod.COMPANION_SITE_LABEL).not.toMatch(/^[a-z]+:/);
  });
});

describe('parseBeeReadyReturnUrl', () => {
  test('accepts kru deep links', () => {
    expect(mod.parseBeeReadyReturnUrl('beeready://kru/plans')).toBe('/kru/plans');
    expect(mod.parseBeeReadyReturnUrl('beeready://kru/profile')).toBe('/kru/profile');
    expect(mod.parseBeeReadyReturnUrl('beeready://kru/receipt?id=pay_123')).toBe('/kru/receipt?id=pay_123');
    expect(mod.parseBeeReadyReturnUrl('beeready://kru')).toBe('/kru');
  });
  test('drops the hash', () => {
    expect(mod.parseBeeReadyReturnUrl('beeready://kru/plans#frag')).toBe('/kru/plans');
  });
  test.each([
    'https://beeready.ing/kru/plans',
    'http://kru/plans',
    'javascript:alert(1)',
    'beeready://evil/path',
    'beeready://kru/../admin',
    'beeready://kru/%2e%2e/admin',
    'beeready://kru/%2E%2E/admin',
    'beeready://kru//evil',
    'beeready:///kru/plans',
    'beeready://kru@evil/plans',
    'beeready://kru/ui-kit',
    'beeready://kru/ui-kit/',
    'beeready://kru/ui-kit?x=1',
    'beeready://kru/%75i-kit',
    'beeready://kru/checkout',
    'beeready://kru/checkout?plan=year',
    'beeready://kru/unknown',
    'beeready://kru/plans/extra',
    '//kru/plans',
    '/kru/plans',
    '',
    'not a url',
    'beeready://',
  ])('rejects %p', (u) => {
    expect(mod.parseBeeReadyReturnUrl(u)).toBeNull();
  });
});

describe('formatReceiptShareText', () => {
  test('paid yearly promptpay receipt', () => {
    const t = mod.formatReceiptShareText(row(), 'สมชาย ใจดี');
    expect(t).toContain('BR-2569-000123');
    expect(t).toContain('รายปี');
    expect(t).toContain('฿1,490.00');
    expect(t).toContain('พร้อมเพย์');
    expect(t).toContain('ชำระแล้ว');
    expect(t).not.toContain('คืนเงินแล้ว');
    expect(t).toContain('สมชาย ใจดี');
    expect(t).toContain('0325569001601');
    expect(t).toContain('FORMULA L CO., LTD.');
  });
  test('refunded monthly card receipt', () => {
    const t = mod.formatReceiptShareText(row({ plan: 'month', method: 'card', amount: 199, refunded: true }), 'Ann');
    expect(t).toContain('รายเดือน');
    expect(t).toContain('฿199.00');
    expect(t).toContain('บัตร');
    expect(t).toContain('คืนเงินแล้ว');
    expect(t).not.toContain('สถานะ: ชำระแล้ว');
  });
});
