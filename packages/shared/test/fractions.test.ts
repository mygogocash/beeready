import { describe, expect, it } from 'vitest';
import { findFractions, mathParts, mathRuns, sayMath } from '../src/fractions';
import { richText } from '../src/kru/print';

const found = (t: string) => findFractions(t).map((f) => `${f.top}|${f.bottom}`);

describe('fractions are drawn stacked', () => {
  it.each([
    ['ค่าเช่าบ้าน 1/4 ของเงินเดือน และค่าอาหาร 1/3', ['1|4', '1|3']],
    ['ใช้ไป1/4ของทั้งหมด', ['1|4']],
    ['10% = 10/100 = 1/10', ['10|100', '1|10']],
    ['2/5, 3/8, 14/111, ?', ['2|5', '3|8', '14|111']],
    ['x/2 + x/3 = 10', ['x|2', 'x|3']],
    ['2x/5 ของ x', ['2x|5']],
    ['4 1/2 ชั่วโมง', ['1|2']],
    ['(7 − 1)/2 = 6/2 = 3', ['7 − 1|2', '6|2']],
    ['1/2 - 1/3 = (3 - 2)/(2×3)', ['1|2', '1|3', '3 - 2|2×3']],
    ['(2/7)y + 3 = (4/7)y', ['2|7', '4|7']],
    ['1/R = 1/R_ก - 1/R_ข', ['1|R', '1|R_ก', '1|R_ข']],
    ['(1/เร็ว - 1/ช้า)', ['1|เร็ว', '1|ช้า']],
    ['1 ≤ A < B/2', ['B|2']],
    ['700 × 100 / 20 = 3,500', ['100|20']],
    ['(1,200/3,000)×100', ['1,200|3,000']],
    // A year-like number inside a sum is still an amount.
    ['(500/2500)×100', ['500|2500']],
    ['1/1000 ของลิตร', ['1|1000']],
    // An equation whose spaces do not break.
    ['20/4\u00A0+\u00A020/10\u00A0=\u00A07', ['20|4', '20|10']],
  ])('%s', (text, want) => expect(found(text)).toEqual(want));
});

describe('other slashes stay as they are', () => {
  it.each([
    'มาตรา 71/10',
    'มาตรา 39/1 และ 39/2',
    'ม.39/1',
    'มาตรา 110 (3/1) ที่เพิ่มใหม่',
    'ว14/2566',
    'คำสั่งที่ 7/2560 มีผลแล้ว',
    'ตามประกาศ 7/2560',
    'นักเรียนห้อง ม.1/2 และ ม.1/3',
    'ห้องม.1/1มีนักเรียน 30 คน',
    'ม.4-6/ปวช.',
    'วันที่ 5/12',
    '12/05/2567',
    '100/50/50',
    'เปิด 24/7',
    '88/1 หมู่ 7',
    'เลขที่ 12/3',
    'ความเร็ว 60 กม./ชม.',
    '20 เมตร/วินาที',
    '5 m/s = 18 km/h',
    '(1) give up / (2) look after',
    'and/or, he/she, TCP/IP, A/B',
    '3 ครั้ง/สัปดาห์',
  ])('%s', (text) => expect(found(text)).toEqual([]));
});

describe('the text around a fraction', () => {
  it('loses nothing', () => {
    const t = 'เหลือ 1/4 และ (x + 2)/3 ตามมาตรา 71/10';
    expect(mathParts(t)).toEqual(['เหลือ ', { top: '1', bottom: '4' }, ' และ ', { top: 'x + 2', bottom: '3' }, ' ตามมาตรา 71/10']);
    expect(mathParts('ไม่มีเศษส่วน')).toEqual(['ไม่มีเศษส่วน']);
    expect(mathParts('')).toEqual([]);
  });
  it('keeps key words, and a law section in bold is not a fraction', () => {
    expect(mathRuns('**x/2** คือครึ่ง')).toEqual([
      { highlight: true, parts: [{ top: 'x', bottom: '2' }] },
      { highlight: false, parts: [' คือครึ่ง'] },
    ]);
    expect(mathRuns('มาตรา **71/10**')[1]).toEqual({ highlight: true, parts: ['71/10'] });
  });
  it('is read aloud in words', () => {
    expect(sayMath('ใช้ไป 1/4 ของเงิน')).toBe('ใช้ไป เศษ 1 ส่วน 4 ของเงิน');
  });
  it('prints stacked, and escaped', () => {
    expect(richText('**1/4** <b> มาตรา 71/10')).toBe('<b><f-r role="img" aria-label="เศษ 1 ส่วน 4"><f-t>1</f-t><f-b>4</f-b></f-r></b> &lt;b&gt; มาตรา 71/10');
  });
});
