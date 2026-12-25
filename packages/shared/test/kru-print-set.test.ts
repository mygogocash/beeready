import { describe, expect, it } from 'vitest';

import type { Question } from '../src/content';
import { PRINT_BEES, type PrintAssets } from '../src/kru/print';
import { type PrintSet, type PrintSetOptions, printSections, renderSetPrintHtml } from '../src/kru/print-set';

const assets: PrintAssets = {
  logo: '/print/logo.svg',
  fonts: { sarabun400: '/s4.ttf', sarabun700: '/s7.ttf', grotesk700: '/g7.ttf' },
  bees: Object.fromEntries(PRINT_BEES.map((b) => [b, `/print/bee-${b}.webp`])) as PrintAssets['bees'],
};

const question = (n: number, more: Partial<Question> = {}): Question => ({ id: `q${n}`, subjectId: 'x', topicId: 't', prompt: `โจทย์ ${n}`, choices: ['a', 'b', 'c', 'd'], ...more });

const setOf = (n: number, more: Partial<PrintSet> = {}): PrintSet => ({
  id: 's',
  kind: n > 60 ? 'full' : n > 20 ? 'subject' : 'lesson',
  title: 'ชุดที่ 1',
  partTitle: 'ภาค ก',
  questions: Array.from({ length: n }, (_, i) => question(i + 1)),
  sections: [],
  ...more,
});

const print = (s: PrintSet, o: Partial<PrintSetOptions> = {}) => renderSetPrintHtml(s, { mode: 'color', userName: 'มะลิ', assets, parts: { questions: true, sheet: true }, ...o });
const rows = (html: string) => [...html.matchAll(/class="rw"><em>(\d+)</g)].map((m) => Number(m[1]));
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('printable set', () => {
  it('groups questions by subject, unless the subjects are mixed or there is one', () => {
    const title = (id: string) => ({ a: 'หนึ่ง', b: 'สอง' })[id];
    const q = (ids: string) => [...ids].map((subjectId) => ({ subjectId }));
    expect(printSections(q('aabbb'), title)).toEqual([
      { title: 'หนึ่ง', from: 1, to: 2 },
      { title: 'สอง', from: 3, to: 5 },
    ]);
    expect(printSections(q('aba'), title)).toEqual([]);
    expect(printSections(q('aa'), title)).toEqual([]);
    expect(printSections(q('ax'), title)).toEqual([]);
  });

  it('prints the papers that were picked', () => {
    const both = print(setOf(20));
    expect(both).toContain('ข้อสอบ 20 ข้อ');
    expect(both).toContain('<h1>กระดาษคำตอบ</h1>');
    expect(both).not.toContain('เวลาที่ใช้'); // the sheet has the date and score lines
    const paper = print(setOf(20), { parts: { questions: true, sheet: false } });
    expect(paper).toContain('เวลาที่ใช้');
    expect(paper).not.toContain('<h1>กระดาษคำตอบ</h1>');
    const sheet = print(setOf(20), { parts: { questions: false, sheet: true } });
    expect(sheet).not.toContain('โจทย์ 1');
    expect(sheet).toContain('<h1>กระดาษคำตอบ</h1>');
  });

  it('has one bubble row per question for every set size', () => {
    const only = { parts: { questions: false, sheet: true } };
    // Up to 20 questions: the same sheet twice on one page, to cut apart.
    expect(rows(print(setOf(20), only))).toEqual([...upTo(20), ...upTo(20)]);
    expect(rows(print(setOf(7), only))).toEqual([...upTo(7), ...upTo(7)]);
    for (const n of [21, 60, 75, 100, 130]) expect(rows(print(setOf(n), only))).toEqual(upTo(n));
    expect(print(setOf(130), only).match(/class="as"/g)).toHaveLength(2);
  });

  it('heads the columns with the subjects when each one starts a column', () => {
    const sections = [
      { title: 'คิดวิเคราะห์', from: 1, to: 50 },
      { title: 'อังกฤษ', from: 51, to: 75 },
      { title: 'ครูที่ดี', from: 76, to: 100 },
    ];
    const html = print(setOf(100, { sections }));
    expect(html).toContain('คิดวิเคราะห์ ข้อ 1–50');
    expect(html).toContain('<h2>อังกฤษ</h2>');
    expect(html).toContain('ครูที่ดี <i></i> / 25');
    const uneven = print(setOf(100, { sections: [{ title: 'หนึ่ง', from: 1, to: 48 }, { title: 'สอง', from: 49, to: 100 }] }), { parts: { questions: false, sheet: true } });
    expect(uneven).not.toContain('<h2>หนึ่ง</h2>');
  });

  it('prints a shared passage once and escapes what it prints', () => {
    const passage = 'เรื่องยาว <script>x</script>';
    const s = setOf(4);
    s.questions[1] = question(2, { passage });
    s.questions[2] = question(3, { passage, prompt: '<img src=x>' });
    const html = print(s, { setUrl: 'beeready.ing/kru/set?id="><b>' });
    expect(html.match(/เรื่องยาว/g)).toHaveLength(1);
    expect(html).toContain('ใช้ตอบข้อ 2–3');
    expect(html).not.toContain('<script>x');
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('id=&quot;&gt;&lt;b&gt;');
  });

  it('never prints an answer, even if one is passed in', () => {
    const s = setOf(20);
    s.questions = s.questions.map((q) => ({ ...q, answerIndex: 2, explanation: 'เพราะเฉลยลับ' }) as Question);
    const html = print(s);
    expect(html).not.toContain('เฉลย');
    expect(html).not.toContain('answerIndex');
  });
});
