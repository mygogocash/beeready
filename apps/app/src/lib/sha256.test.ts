// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';

import { sha256Hex } from './sha256';

describe('sha256Hex', () => {
  it('matches NIST FIPS 180-4 test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('matches node:crypto for UTF-8 Thai text and emoji surrogate pairs', () => {
    for (const s of ['สวัสดีครูผู้ช่วย 🐝', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(130)]) {
      const expected = createHash('sha256').update(s, 'utf8').digest('hex');
      expect(sha256Hex(s)).toBe(expected);
    }
  });

  it('falls back cleanly when TextEncoder is unavailable', () => {
    const orig = globalThis.TextEncoder;
    try {
      // @ts-expect-error simulating older Hermes without TextEncoder
      globalThis.TextEncoder = undefined;
      for (const s of ['', 'abc', 'สวัสดีครูผู้ช่วย 🐝']) {
        const expected = createHash('sha256').update(s, 'utf8').digest('hex');
        expect(sha256Hex(s)).toBe(expected);
      }
    } finally {
      globalThis.TextEncoder = orig;
    }
  });
});
