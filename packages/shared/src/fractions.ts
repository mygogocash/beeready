/**
 * Fractions in lesson and question text are written on one line ("1/2", "x/3", "(7 − 1)/2") and
 * always drawn stacked, one number over the other. This finds them, and leaves alone every other
 * slash: law sections (มาตรา 71/10), circulars (ว14/2566), dates, class rooms (ม.1/2), addresses,
 * units (กม./ชม.) and "and/or" words. The text itself is never changed.
 */
import { splitHighlights } from './content';

export interface Fraction {
  top: string;
  bottom: string;
}

export type MathPart = string | Fraction;

/** Text pieces of one bold or plain run, in order. */
export interface MathRun {
  highlight: boolean;
  parts: MathPart[];
}

const NUM = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
/** One pair of brackets that holds a sum, a product or a percentage. */
const GROUP = String.raw`\((?=[^()\n]*[+×÷*−%–-])[^()\n]{1,50}\)`;
const TOP = String.raw`${GROUP}|${NUM}[A-Za-z]?[²³]?|[A-Za-z][²³]?`;
const BOTTOM = String.raw`${GROUP}|${NUM}|[A-Za-z](?:_[ก-๙A-Za-z]+)?[²³]?|[ก-๙]+`;
const FRACTION = new RegExp(`(?<![\\d.,/_A-Za-z]|\\d[-–])(${TOP})([ \\u00A0]?)/([ \\u00A0]?)(${BOTTOM})(?![\\d_/]|[.,]\\d|[ \\u00A0]/)`, 'g');

/** Numbers with a slash that are names, not amounts, plus the ones listed right after them. */
const REF = String.raw`(?:\d+(?:/\d+)?(?:[ \u00A0]*\(\d+(?:/\d+)?\))*)`;
const NAMED = new RegExp(
  [
    // Law sections and circulars, rooms and grades, dates, house numbers.
    String.raw`(?:มาตรา|(?<![ก-๙])ม\.|ห้อง|(?<![ก-๙])ป\.|(?<![ก-๙])ว[ \u00A0]?(?=\d)|ข้อที่|ฉบับที่|เลขที่|ครั้งที่|วันที่|หนังสือที่|ระเบียบที่|คำสั่งที่|section|sections|room|flat|no\.)[ \u00A0]*${REF}(?:[ \u00A0]*(?:,|และ|หรือ|ถึง|กับ|and|or|to|-|–)[ \u00A0]*${REF}(?![ \u00A0]*ของ))*`,
    // 88/1 หมู่ 7
    String.raw`\d+/\d+(?=[ \u00A0]*(?:หมู่|ม\.|ถ\.|ถนน|ซ\.|ซอย))`,
    // 12/05/2567, 100/50/50
    String.raw`\d+(?:[ \u00A0]?/[ \u00A0]?\d+){2,}`,
    String.raw`(?<!\d)24/7(?!\d)`,
    String.raw`\bm/s\b`,
  ].join('|'),
  'gi',
);

/** 16/2560: a running number and a Buddhist or Christian year, unless it is part of a sum. */
const YEAR = /^(?:2[45]\d\d|19\d\d|20\d\d)$/;
const MATH_BEFORE = /[=×÷+−<>≤≥≈:][ \u00A0(]*$|[^\d][-–][ \u00A0(]*$/;
const MATH_AFTER = /^\)?[ \u00A0]*[=×÷+−<>≤≥≈]|^\)?[ \u00A0]+[-–][ \u00A0]/;

const unwrap = (s: string) => (s.startsWith('(') ? s.slice(1, -1).trim() : s);

/** Every fraction in plain text (no ** marks): where it is, and its two parts. */
export function findFractions(text: string): (Fraction & { start: number; end: number })[] {
  if (!text.includes('/')) return [];
  const named = [...text.matchAll(NAMED)].map((m) => [m.index, m.index + m[0].length] as const);
  const out: (Fraction & { start: number; end: number })[] = [];
  for (const m of text.matchAll(FRACTION)) {
    const [whole, top, gapA, gapB, bottom] = m as unknown as [string, string, string, string, string];
    const start = m.index;
    const end = start + whole.length;
    if (named.some(([a, b]) => start < b && end > a)) continue;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const inMath = MATH_BEFORE.test(before) || MATH_AFTER.test(after);
    const words = /^[ก-๙]/.test(bottom);
    const letters = /^[A-Za-z]/.test(top) && /^[A-Za-z]/.test(bottom);
    // "and/or", "A/B" and "1/ภาคเรียน" are words; a letter or word is an amount only inside a sum.
    if (/^[A-Za-z]/.test(bottom) && /^[A-Za-z]/.test(after)) continue;
    if ((letters || words) && !inMath) continue;
    if (words && (top !== '1' || gapA || gapB)) continue;
    if ((gapA || gapB) && !inMath && !top.startsWith('(') && !bottom.startsWith('(')) continue;
    if (YEAR.test(bottom) && !inMath) continue;
    out.push({ start, end, top: unwrap(top), bottom: unwrap(bottom) });
  }
  return out;
}

function cut(text: string, from: number, fractions: ReturnType<typeof findFractions>): MathPart[] {
  const to = from + text.length;
  const parts: MathPart[] = [];
  let at = from;
  for (const f of fractions) {
    if (f.start < from || f.end > to) continue;
    if (f.start > at) parts.push(text.slice(at - from, f.start - from));
    parts.push({ top: f.top, bottom: f.bottom });
    at = f.end;
  }
  if (at < to) parts.push(text.slice(at - from));
  return parts;
}

/** Plain text as words and fractions. */
export function mathParts(text: string): MathPart[] {
  return cut(text, 0, findFractions(text));
}

/** Text with **key term** marks as runs of words and fractions (a law section in bold still counts as one). */
export function mathRuns(text: string): MathRun[] {
  const runs = splitHighlights(text);
  const fractions = findFractions(runs.map((r) => r.text).join(''));
  let at = 0;
  return runs.map((r) => {
    const parts = cut(r.text, at, fractions);
    at += r.text.length;
    return { highlight: r.highlight, parts };
  });
}

/** How a fraction is read aloud: "เศษ 1 ส่วน 2". */
export function sayFraction(f: Fraction): string {
  return `เศษ ${f.top} ส่วน ${f.bottom}`;
}

/** The whole text for a screen reader, with every fraction in words. */
export function sayMath(text: string): string {
  return mathParts(text)
    .map((p) => (typeof p === 'string' ? p : ` ${sayFraction(p)} `))
    .join('')
    .replace(/ {2,}/g, ' ')
    .trim();
}
