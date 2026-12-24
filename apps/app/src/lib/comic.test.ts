// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { expect, test } from 'bun:test';

import { comicOf } from './comic';

const beatText = (b) => [b.say ?? '', ...(b.steps ?? [])].join(' ');
const words = (c) => [c.title ?? '', ...c.beats.map(beatText)].join(' ').replace(/[\s*:]/g, '');

test('a trick becomes three panels and keeps every word, in order', () => {
  const c = comicOf('ทริก: สีแดงอยู่บน **สีเขียว** แต่สีน้ำเงินอยู่ล่างสุดของกล่อง ส่วนสีเหลืองไม่อยู่ในกล่องนี้เลย');
  expect(c.beats.map((b) => b.say)).toEqual(['สีแดงอยู่บน **สีเขียว**', 'แต่สีน้ำเงินอยู่ล่างสุดของกล่อง', 'ส่วนสีเหลืองไม่อยู่ในกล่องนี้เลย']);
});

test('a bold opening line is the title', () => {
  const c = comicOf('**วิธีจำสี**: สีแดงอยู่บนสุดของกล่อง แต่สีเขียวอยู่ล่างสุด');
  expect(c.title).toBe('วิธีจำสี');
  expect(words(c)).toBe('วิธีจำสีสีแดงอยู่บนสุดของกล่องแต่สีเขียวอยู่ล่างสุด');
});

test('a list in one line becomes numbered steps that run on to the next panel', () => {
  const c = comicOf('ทำตามนี้ (1) เปิดกล่อง (2) หยิบสี (3) ปิดกล่อง');
  expect(c.beats.map((b) => [b.say, b.steps, b.from])).toEqual([
    ['ทำตามนี้', undefined, undefined],
    [undefined, ['เปิดกล่อง', 'หยิบสี'], undefined],
    [undefined, ['ปิดกล่อง'], 3],
  ]);
});

test('bold that runs over several steps stays bold in each', () => {
  const c = comicOf('หายใจ 2 รอบ: **เข้า 4 → กลั้น 4 → ออก 4**');
  expect(c.beats.flatMap((b) => b.steps ?? [])).toEqual(['**เข้า 4**', '**กลั้น 4**', '**ออก 4**']);
});

test('a sum in brackets is not a list, and an arrow that means "then" is not a step', () => {
  expect(words(comicOf('คำตอบคือ (26 - 20) ÷ 2 = 3 ตัว'))).toBe('คำตอบคือ(26-20)÷2=3ตัว');
  expect(comicOf('ถ้าเห็นสีแดง → ต้องหยุดรถทันที! ถ้าเห็นสีเขียว → ต้องขับรถต่อไป').beats.every((b) => !b.steps)).toBe(true);
});

test('never cut inside bold, brackets or quotes; a very short tip is one panel', () => {
  for (const b of comicOf('คำว่า "แดง แต่ ไม่เขียว" กับ (ฟ้า แต่ ไม่ม่วง) และ **ส้ม แต่ ไม่ดำ** เป็นคนละสีกัน').beats) {
    expect((b.say.match(/\*\*/g) ?? []).length % 2).toBe(0);
    expect((b.say.match(/"/g) ?? []).length % 2).toBe(0);
    expect((b.say.match(/\(/g) ?? []).length).toBe((b.say.match(/\)/g) ?? []).length);
  }
  expect(comicOf('อ่านโจทย์สองรอบ').beats).toHaveLength(1);
});
