import { describe, expect, it } from 'vitest';

import { KRU_ERROR_INVALID, KRU_ERROR_OFFLINE, KRU_ERROR_SERVER, kruErrorMessage } from '../src';

describe('kruErrorMessage', () => {
  it('names known codes, whatever the status', () => {
    expect(kruErrorMessage(403, 'trial_ended')).toContain('ครบกำหนด');
    expect(kruErrorMessage(409, 'account_changed')).toContain('แท็บอื่น');
    expect(kruErrorMessage(401, 'INVALID_EMAIL_OR_PASSWORD')).toBe('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
  });
  it('falls back on the status', () => {
    expect(kruErrorMessage(0, null)).toBe(KRU_ERROR_OFFLINE);
    expect(kruErrorMessage(502, 'Bad Gateway')).toBe(KRU_ERROR_SERVER);
    expect(kruErrorMessage(429, 'whatever')).toContain('รอสักครู่');
    expect(kruErrorMessage(400, 'invalid_whatever')).toBe(KRU_ERROR_INVALID);
    expect(kruErrorMessage(418, 'teapot', 'X')).toBe('X');
  });
});
