/** The contact form's validator, shared by the app (before sending) and the Worker (before storing). */
import { describe, expect, it } from 'vitest';

import { CONTACT_LIMITS, CONTACT_TOPICS, isHoneypotFilled, validateContact } from '../src';

const valid = { name: 'สมชาย', email: 'somchai@example.com', topic: 'usage', message: 'เปิดหน้าข้อสอบจำลองแล้วค้างครับ' };

describe('validateContact', () => {
  it('accepts a complete message and trims it', () => {
    const r = validateContact({ ...valid, name: '  สมชาย ', message: `  ${valid.message}\r\n` });
    expect(r).toEqual({ ok: true, value: { name: 'สมชาย', email: valid.email, topic: 'usage', message: valid.message } });
  });

  it('treats the name as optional', () => {
    for (const name of [undefined, null, '', '   ']) {
      const r = validateContact({ ...valid, name });
      expect(r.ok && r.value.name).toBeNull();
    }
  });

  it('reports every missing field at once', () => {
    expect(validateContact({})).toEqual({ ok: false, errors: { email: 'required', topic: 'required', message: 'required' } });
    expect(validateContact(null)).toEqual({ ok: false, errors: { email: 'required', topic: 'required', message: 'required' } });
    expect(validateContact('text')).toMatchObject({ ok: false });
  });

  it('rejects malformed email addresses', () => {
    for (const email of ['somchai', 'somchai@', '@example.com', 'som chai@example.com', 'somchai@example', 'a@b@c.com', 'somchai@.com']) {
      expect(validateContact({ ...valid, email }), email).toEqual({ ok: false, errors: { email: 'invalid' } });
    }
    expect(validateContact({ ...valid, email: `${'a'.repeat(250)}@x.co` })).toEqual({ ok: false, errors: { email: 'too_long' } });
    expect(validateContact({ ...valid, email: 'ส.ม@ตัวอย่าง.ไทย' }).ok).toBe(true);
  });

  it('accepts only the listed topics', () => {
    for (const topic of CONTACT_TOPICS) expect(validateContact({ ...valid, topic }).ok).toBe(true);
    expect(validateContact({ ...valid, topic: 'refund' })).toEqual({ ok: false, errors: { topic: 'invalid' } });
    expect(validateContact({ ...valid, topic: 1 })).toEqual({ ok: false, errors: { topic: 'invalid' } });
  });

  it('bounds the message and the name, counting characters (not UTF-16 units)', () => {
    expect(validateContact({ ...valid, message: 'สั้นไป' })).toEqual({ ok: false, errors: { message: 'too_short' } });
    const max = 'ก'.repeat(CONTACT_LIMITS.messageMax);
    expect(validateContact({ ...valid, message: max }).ok).toBe(true);
    expect(validateContact({ ...valid, message: `${max}ก` })).toEqual({ ok: false, errors: { message: 'too_long' } });
    // 10 emoji are 20 UTF-16 units but 10 characters: long enough.
    expect(validateContact({ ...valid, message: '🐝'.repeat(10) }).ok).toBe(true);
    expect(validateContact({ ...valid, name: 'ก'.repeat(CONTACT_LIMITS.name + 1) })).toEqual({ ok: false, errors: { name: 'too_long' } });
    expect(validateContact({ ...valid, name: 42 })).toEqual({ ok: false, errors: { name: 'invalid' } });
  });

  it('removes control and bidi-override characters but keeps line breaks', () => {
    const r = validateContact({ ...valid, message: 'บรรทัดแรก\u0007\r\nบรรทัดที่สอง‮' });
    expect(r.ok && r.value.message).toBe('บรรทัดแรก\nบรรทัดที่สอง');
    // Only control characters: nothing left.
    expect(validateContact({ ...valid, message: '\u0000\u0001\u0002' })).toEqual({ ok: false, errors: { message: 'required' } });
  });
});

describe('isHoneypotFilled', () => {
  it('is true only when the hidden field has a value', () => {
    expect(isHoneypotFilled({ ...valid })).toBe(false);
    expect(isHoneypotFilled({ ...valid, website: '' })).toBe(false);
    expect(isHoneypotFilled({ ...valid, website: null })).toBe(false);
    expect(isHoneypotFilled({ ...valid, website: 'https://spam.example' })).toBe(true);
    expect(isHoneypotFilled({ ...valid, website: ' ' })).toBe(true);
    expect(isHoneypotFilled({ ...valid, website: 0 })).toBe(true);
    expect(isHoneypotFilled(null)).toBe(false);
  });
});
