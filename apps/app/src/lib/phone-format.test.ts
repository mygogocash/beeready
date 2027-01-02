// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { describe, expect, mock, test } from 'bun:test';

mock.module('react-native', () => ({ Platform: { OS: 'ios' }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }));

describe('firebase-phone helpers', () => {
  test('normalizeThaiPhone converts valid Thai mobile numbers to E.164', async () => {
    const { normalizeThaiPhone } = await import('./firebase-phone');
    expect(normalizeThaiPhone('081-234-5678')).toBe('+66812345678');
    expect(normalizeThaiPhone('061 234 5678')).toBe('+66612345678');
    expect(normalizeThaiPhone('0998887777')).toBe('+66998887777');
    expect(normalizeThaiPhone('+66812345678')).toBe('+66812345678');
    expect(normalizeThaiPhone('66812345678')).toBe('+66812345678');
    expect(normalizeThaiPhone('02-123-4567')).toBeNull();
    expect(normalizeThaiPhone('')).toBeNull();
  });

  test('firebasePhoneErrorMessage returns Thai messages for known codes', async () => {
    const { firebasePhoneErrorMessage } = await import('./firebase-phone');
    expect(firebasePhoneErrorMessage({ code: 'auth/invalid-verification-code' })).toContain('OTP');
    expect(firebasePhoneErrorMessage({ code: 'auth/quota-exceeded' })).toContain('โควตา');
    expect(firebasePhoneErrorMessage(new Error('unknown'))).toContain('OTP');
  });

  test('sendPhoneOtp refuses cleanly on native platforms without touching DOM', async () => {
    const { sendPhoneOtp } = await import('./firebase-phone');
    await expect(
      sendPhoneOtp(
        { apiKey: 'k', authDomain: 'd', projectId: 'p' },
        '+66812345678',
        'recaptcha-id',
      ),
    ).rejects.toThrow('phone_web_only');
  });
});
