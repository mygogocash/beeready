import { describe, expect, it } from 'vitest';

import {
  DISPLAY_NAME_MESSAGES,
  RANKING_DAILY_XP_CAP,
  RANKING_SETTLE_MS,
  WEEK_MS,
  displayNameLength,
  formatTimeLeft,
  hasProfanity,
  isWeekId,
  msLeftInWeek,
  nicknameFor,
  previousWeekId,
  rankedXp,
  validateDisplayName,
  weekIdOf,
  weekOf,
  weekFinal,
  weekRange,
  weekStart,
} from '../src';

/** An instant given as a Bangkok wall-clock time (UTC+7). */
function bkk(iso: string): number {
  return Date.parse(`${iso}+07:00`);
}

describe('Bangkok league weeks', () => {
  it('runs from Monday 00:00 to Sunday 23:59:59.999 Bangkok time', () => {
    // 2026-12-07 is a Monday: ISO week 50.
    expect(weekIdOf(bkk('2026-12-07T00:00:00.000'))).toBe('2026-W50');
    expect(weekIdOf(bkk('2026-12-13T23:59:59.999'))).toBe('2026-W50');
    expect(weekIdOf(bkk('2026-12-14T00:00:00.000'))).toBe('2026-W51');
    expect(weekIdOf(bkk('2026-12-06T23:59:59.999'))).toBe('2026-W49');
  });

  it('uses the Bangkok day, not the UTC day, around the boundary', () => {
    // Sunday 17:00 UTC is already Monday in Bangkok: a UTC week would still say W50.
    expect(weekIdOf(Date.parse('2026-12-13T16:59:59.999Z'))).toBe('2026-W50');
    expect(weekIdOf(Date.parse('2026-12-13T17:00:00.000Z'))).toBe('2026-W51');
    // Monday 06:59 Bangkok is still Sunday in UTC.
    expect(weekIdOf(Date.parse('2026-12-13T23:59:00.000Z'))).toBe('2026-W51');
  });

  it('gives the exact start and end instants of a week', () => {
    const w = weekRange('2026-W50');
    expect(w.start).toBe(Date.parse('2026-12-06T17:00:00.000Z'));
    expect(w.end).toBe(Date.parse('2026-12-13T17:00:00.000Z'));
    expect(w.end - w.start).toBe(WEEK_MS);
    expect(weekOf(bkk('2026-12-10T12:00:00'))).toEqual(w);
  });

  it('follows ISO 8601 week years around 1 January', () => {
    // 2026 starts on a Thursday, so it has a week 53 that ends in 2027.
    expect(weekIdOf(bkk('2026-12-28T00:00:00'))).toBe('2026-W53');
    expect(weekIdOf(bkk('2027-01-03T23:59:59.999'))).toBe('2026-W53');
    expect(weekIdOf(bkk('2027-01-04T00:00:00'))).toBe('2027-W01');
    // 2025-12-29 (Monday) is in 2026-W01.
    expect(weekIdOf(bkk('2025-12-29T00:00:00'))).toBe('2026-W01');
    expect(weekIdOf(bkk('2025-12-28T23:59:59'))).toBe('2025-W52');
    expect(previousWeekId('2027-W01')).toBe('2026-W53');
    expect(previousWeekId('2026-W01')).toBe('2025-W52');
    expect(previousWeekId('2026-W51')).toBe('2026-W50');
  });

  it('validates week IDs', () => {
    expect(isWeekId('2026-W50')).toBe(true);
    expect(isWeekId('2026-W53')).toBe(true);
    expect(isWeekId('2025-W53')).toBe(false); // 2025 has 52 weeks
    expect(isWeekId('2026-W00')).toBe(false);
    expect(isWeekId('2026-W54')).toBe(false);
    expect(isWeekId('2026-50')).toBe(false);
    expect(isWeekId(50)).toBe(false);
    expect(weekStart('nope')).toBeNull();
    expect(() => weekRange('2025-W53')).toThrow();
  });

  it('counts the time left in the week', () => {
    expect(msLeftInWeek(bkk('2026-12-13T23:00:00'))).toBe(3_600_000);
    expect(msLeftInWeek(bkk('2026-12-07T00:00:00'))).toBe(WEEK_MS);
    expect(formatTimeLeft(WEEK_MS)).toBe('7 วัน');
    expect(formatTimeLeft(2 * 86_400_000 + 5 * 3_600_000 + 59_000)).toBe('2 วัน 5 ชม.');
    expect(formatTimeLeft(5 * 3_600_000 + 12 * 60_000)).toBe('5 ชม. 12 นาที');
    expect(formatTimeLeft(3_600_000)).toBe('1 ชม.');
    expect(formatTimeLeft(59 * 60_000 + 59_000)).toBe('59 นาที');
    expect(formatTimeLeft(30_000)).toBe('ไม่ถึง 1 นาที');
    expect(formatTimeLeft(-5)).toBe('ไม่ถึง 1 นาที');
  });

  it('settles a week one hour after it ends', () => {
    expect(RANKING_SETTLE_MS).toBe(3_600_000);
    // 2026-W50 ends Monday 14 December 00:00 Bangkok.
    expect(weekFinal('2026-W50', bkk('2026-12-13T23:59:59'))).toBe(false);
    expect(weekFinal('2026-W50', bkk('2026-12-14T00:59:59'))).toBe(false);
    expect(weekFinal('2026-W50', bkk('2026-12-14T01:00:00'))).toBe(true);
  });
});

describe('ranked XP', () => {
  it('counts the attempt XP while the day is under the cap', () => {
    expect(RANKING_DAILY_XP_CAP).toBe(500);
    expect(rankedXp({ kind: 'lesson', xp: 60, mockTakenBefore: false, rankedToday: 0 })).toBe(60);
    expect(rankedXp({ kind: 'drill', xp: 90, mockTakenBefore: false, rankedToday: 400 })).toBe(90);
  });

  it('caps a day at RANKING_DAILY_XP_CAP, counting part of the attempt that crosses it', () => {
    expect(rankedXp({ kind: 'lesson', xp: 60, mockTakenBefore: false, rankedToday: 480 })).toBe(20);
    expect(rankedXp({ kind: 'lesson', xp: 60, mockTakenBefore: false, rankedToday: 500 })).toBe(0);
    expect(rankedXp({ kind: 'lesson', xp: 60, mockTakenBefore: false, rankedToday: 900 })).toBe(0);
    expect(rankedXp({ kind: 'lesson', xp: 60, mockTakenBefore: false, rankedToday: 0, cap: 50 })).toBe(50);
  });

  it('counts only the first attempt of each mock exam', () => {
    expect(rankedXp({ kind: 'mock', xp: 150, mockTakenBefore: false, rankedToday: 0 })).toBe(150);
    expect(rankedXp({ kind: 'mock', xp: 150, mockTakenBefore: true, rankedToday: 0 })).toBe(0);
    // The rule is for mock exams only: a lesson retake still counts (under the cap).
    expect(rankedXp({ kind: 'lesson', xp: 60, mockTakenBefore: true, rankedToday: 0 })).toBe(60);
  });

  it('never goes below zero', () => {
    expect(rankedXp({ kind: 'lesson', xp: 0, mockTakenBefore: false, rankedToday: 0 })).toBe(0);
    expect(rankedXp({ kind: 'lesson', xp: -10, mockTakenBefore: false, rankedToday: -50 })).toBe(0);
  });
});

describe('nicknames', () => {
  it('are stable, Thai, and say nothing about the user ID', () => {
    const id = 'Xq3TzLkP0aV9bN2mC8dE';
    const nick = nicknameFor(id);
    expect(nick).toMatch(/^ผึ้ง\S+ \d{4}$/);
    expect(nicknameFor(id)).toBe(nick);
    expect(nick).not.toContain(id.slice(0, 4));
    const many = new Set(Array.from({ length: 200 }, (_, i) => nicknameFor(`user-${i}`)));
    expect(many.size).toBeGreaterThan(190);
    expect(validateDisplayName(nick)).toEqual({ ok: true, name: nick });
  });
});

describe('display names', () => {
  it.each([
    ['สมชาย', 'สมชาย'],
    ['  สม   ชาย  ', 'สม ชาย'],
    ['น้องผึ้ง_2027', 'น้องผึ้ง_2027'],
    ['ณัฐพงษ์ ศรีสุข', 'ณัฐพงษ์ ศรีสุข'],
    ['Bee-Ready.Fan'.replace('Ready', 'Keen'), 'Bee-Keen.Fan'],
    ['ผึ้ง ๑๒๓', 'ผึ้ง ๑๒๓'],
    ['ไปๆมาๆ', 'ไปๆมาๆ'],
    ['ก\u0E48ข', 'ก\u0E48ข'],
    ['น\u0E49\u0E33ใส', 'น\u0E49\u0E33ใส'],
  ])('accepts %j', (raw, name) => {
    expect(validateDisplayName(raw)).toEqual({ ok: true, name });
  });

  it('counts Thai letters the way a reader does', () => {
    // ณ ั ฐ พ ง ษ ์ : the marks above a letter do not count.
    expect(displayNameLength('ณัฐพงษ์')).toBe(5);
    const twenty = 'กี่'.repeat(20); // 20 letters, 60 code points
    expect(validateDisplayName('ที่'.repeat(13))).toMatchObject({ ok: true }); // 13 letters, 39 code points
    expect(validateDisplayName(twenty)).toEqual({ ok: false, error: 'too_long' }); // over 40 code points
    expect(validateDisplayName('ก'.repeat(20))).toMatchObject({ ok: true });
    expect(validateDisplayName('ก'.repeat(21))).toEqual({ ok: false, error: 'too_long' });
  });

  it.each<[unknown, string]>([
    ['', 'empty'],
    ['   ', 'empty'],
    [null, 'empty'],
    [42, 'empty'],
    ['a', 'too_short'],
    ['ก', 'too_short'],
    ['abcdefghijklmnopqrstu', 'too_long'],
    ['ผึ้ง🐝', 'invalid_chars'],
    ['<script>', 'invalid_chars'],
    ['ab\u200Bcd', 'invalid_chars'],
    ['ab\ncd', 'ok'],
    ['\u0E48กข', 'invalid_chars'],
    ['กข \u0E48', 'invalid_chars'],
    ['ก\u0E48\u0E48\u0E48ข', 'invalid_chars'],
    ['ก.\u0E48ข', 'invalid_chars'],
    ['ab\u0E34cd', 'invalid_chars'],
    ['ก1\u0E49ข', 'invalid_chars'],
    ['กา\u0E48ข', 'invalid_chars'],
    ['1234', 'invalid_chars'],
    ['._-', 'invalid_chars'],
    ['฿฿฿', 'invalid_chars'],
    ['Admin', 'reserved'],
    ['BeeReady Fan', 'reserved'],
    ['ทีมงาน', 'reserved'],
    ['ทีมๆงาน', 'reserved'],
    ['แอด ฯ มิน', 'reserved'],
    ['แอดมินเอง', 'reserved'],
  ])('rejects %j (%s)', (raw, error) => {
    const result = validateDisplayName(raw);
    if (error === 'ok') expect(result.ok).toBe(true);
    else expect(result).toEqual({ ok: false, error });
  });

  it.each([
    'fuck',
    'F u c k',
    'fuuuuck',
    'f.u.c.k',
    'b1tch',
    'ShitHead',
    'MotherFather'.replace('Father', 'fucker'),
    'ass',
    'Dick',
    'big cock',
    'ควย',
    'ไอ้เหี้ย',
    'เหี้ยๆ',
    'มึงอะ',
    'หี หี',
    'อีดอกทอง',
    'เย็ดแม่',
    'ส้นตีน',
  ])('rejects the profane %j', (raw) => {
    expect(hasProfanity(raw)).toBe(true);
    expect(validateDisplayName(raw)).toEqual({ ok: false, error: 'profanity' });
  });

  it.each([
    // Everyday Thai words that contain a short profane word.
    'หีบเพลง',
    'กูเกิลแฟน',
    'สัดส่วนดี',
    'แม่งาน',
    'เชี่ยวชาญ',
    'ก๋วยเตี๋ยว',
    'เหี่ยวเฉา',
    'แกงกะหรี่',
    // Names and words that contain an English one.
    'Pornthip',
    'Porn',
    'Scunthorpe',
    'Cucumber',
    'Class Ace',
    'Dickens',
    'Swanky',
    'Assumption',
  ])('accepts the everyday %j', (raw) => {
    expect(hasProfanity(raw)).toBe(false);
    expect(validateDisplayName(raw).ok).toBe(true);
  });

  it('has a Thai message for every error', () => {
    for (const message of Object.values(DISPLAY_NAME_MESSAGES)) expect(message).toMatch(/[\u0E01-\u0E4E]/);
  });
});
