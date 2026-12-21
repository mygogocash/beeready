import { describe, expect, it } from 'vitest';

import { channelsFor, DEFAULT_NOTICE_PREFS, dueDateNotices, inQuietHours, kindOn, normaliseTime, parseNoticePrefs, trialNotice } from '../src/kru/notices';

describe('notice prefs', () => {
  it('normalises typed times', () => {
    expect(normaliseTime('7.5')).toBe('07:05');
    expect(normaliseTime('19:30')).toBe('19:30');
    expect(normaliseTime('25:00')).toBeNull();
  });
  it('rejects a bad field and keeps the rest', () => {
    expect(parseNoticePrefs({ studyAt: 'x' })).toEqual({ ok: false, field: 'studyAt' });
    const r = parseNoticePrefs({ trial: false, studyAt: '20:00' });
    expect(r.ok && r.prefs.trial).toBe(false);
    expect(r.ok && r.prefs.studyAt).toBe('20:00');
  });
  it('quiet hours wrap midnight', () => {
    expect(inQuietHours(DEFAULT_NOTICE_PREFS, 22 * 60)).toBe(true);
    expect(inQuietHours(DEFAULT_NOTICE_PREFS, 7 * 60)).toBe(true);
    expect(inQuietHours(DEFAULT_NOTICE_PREFS, 12 * 60)).toBe(false);
  });
  it('slip news can not be switched off', () => {
    const prefs = { ...DEFAULT_NOTICE_PREFS, slip: false } as typeof DEFAULT_NOTICE_PREFS;
    expect(kindOn(prefs, 'slip')).toBe(true);
    expect(channelsFor(DEFAULT_NOTICE_PREFS, 'nudge')).not.toContain('line');
  });
});

describe('notice copy', () => {
  it('dates are due 7 and 1 days before', () => {
    const d = [{ day: '2027-01-05' }, { day: '2027-01-24' }];
    expect(dueDateNotices(d, '2026-12-29')).toEqual([[d[0], 7]]);
    expect(dueDateNotices(d, '2027-01-04')).toEqual([[d[0], 1]]);
  });
  it('trial copy names the last day', () => {
    expect(trialNotice(1, '2027-01-05', { year: 245, month: 45, yearList: 540 }).title).toBe('วันนี้วันสุดท้ายของทดลองฟรี');
  });
});
