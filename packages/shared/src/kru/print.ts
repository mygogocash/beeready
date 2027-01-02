/**
 * Printable A4 lesson pages (L's locked print templates, 2026-12-16; guide: GUIDE.md in project
 * files beeready-print/). One lesson prints as:
 *   1. the lesson page(s): hero, the sections, then the "ลองทำ 5 ข้อ" next-page strip;
 *   2. the question page: date / time / score line, the plain bold guideline, 5 questions;
 *   3. the เฉลย page(s): short answers, then per question the answer chip, วิธีคิด and every choice
 *      (✓ row solid, ✗ rows striped), then the review box.
 *
 * Rules from L that the layout keeps:
 * - Pagination: a page need not be full. Whole sections go on a page; a section that does not fit
 *   moves to the next page whole (a long section splits between its blocks, never inside one).
 *   Content is never stretched to fill a page. Done in the page itself (PAGINATE_SCRIPT) by
 *   measuring, because only the browser knows the text height.
 * - The same job uses the same design everywhere: every page that continues ends with the soft
 *   strip "… พลิกหน้า →" (never a dashed text line).
 * - Colour version: honey yellow is the main colour; other colours only on small spots (headings,
 *   icons, pills, highlight chips, highlighter). Black-and-white version: greys only.
 * - No watermark. The footer says who the copy is for.
 *
 * renderPrintHtml() is pure (a string in, a string out) so it is tested here and used by the app.
 */

import { type MathPart, mathRuns, sayFraction } from '../fractions';
import type { LessonBlock, LessonDoc } from './lesson';
import { sanitizeSafeSvg } from './svg-sanitize';

export type PrintMode = 'color' | 'bw';

/** A quiz question with its answer, for the เฉลย pages (only the print API sends these). */
export interface PrintQuestion {
  id: string;
  prompt: string;
  choices: string[];
  answerIndex: number;
  explanation?: string;
  /** Optional step-by-step วิธีคิด (shown as numbered lines instead of the explanation). */
  steps?: string[];
  /** Optional reason per wrong choice, by choice index ("ทำไมข้ออื่นผิด"). */
  wrongWhy?: Record<string, string>;
}

export interface PrintLesson {
  doc: LessonDoc;
  questions: PrintQuestion[];
}

/** URLs of the files the page loads (fonts, logo, bee stickers). */
export interface PrintAssets {
  logo: string;
  fonts: { sarabun400: string; sarabun700: string; grotesk700: string };
  bees: Record<PrintBee, string>;
}

export type PrintBee = 'ready' | 'point' | 'lightbulb' | 'flex' | 'hold-pencil' | 'review' | 'thumbs-up';

export const PRINT_BEES: readonly PrintBee[] = ['ready', 'point', 'lightbulb', 'flex', 'hold-pencil', 'review', 'thumbs-up'];

export interface PrintOptions {
  mode: PrintMode;
  /** The learner's name for the footer ("ใช้ส่วนตัวสำหรับ …"). */
  userName: string;
  assets: PrintAssets;
  /**
   * Marker highlights on key words (highlighter and chips). Default true;
   * false is the plain version: same pages, key words only bold.
   */
  highlight?: boolean;
  /** Document title (browser tab, default PDF file name). */
  title?: string;
  /** Open the print dialog once fonts and pictures are ready. Default true. */
  autoPrint?: boolean;
}

/**
 * An asset URL that is safe inside url("…") in the page's style sheet and in attributes: only
 * http(s) or same-origin paths, with no quotes, brackets, angle brackets, spaces or backslashes.
 */
export function safeAssetUrl(u: string): string {
  if (!/^(https?:\/\/|\/(?!\/))[^"'()<>\s\\]*$/.test(u)) throw new Error(`unsafe print asset url: ${u}`);
  return u;
}

export function safeAssets(a: PrintAssets): PrintAssets {
  return {
    logo: safeAssetUrl(a.logo),
    fonts: { sarabun400: safeAssetUrl(a.fonts.sarabun400), sarabun700: safeAssetUrl(a.fonts.sarabun700), grotesk700: safeAssetUrl(a.fonts.grotesk700) },
    bees: Object.fromEntries(PRINT_BEES.map((b) => [b, safeAssetUrl(a.bees[b])])) as Record<PrintBee, string>,
  };
}

export const CHOICE_LABELS = ['ก', 'ข', 'ค', 'ง', 'จ', 'ฉ'];

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Escaped words, with each fraction stacked (its own tags, so no page style for b, i or span reaches it). */
function mathHtml(parts: MathPart[]): string {
  return parts
    .map((p) =>
      typeof p === 'string' ? escapeHtml(p) : `<f-r role="img" aria-label="${escapeHtml(sayFraction(p))}"><f-t>${escapeHtml(p.top)}</f-t><f-b>${escapeHtml(p.bottom)}</f-b></f-r>`,
    )
    .join('');
}

/** Escaped text with **bold** turned into `tag` (b for body text, u for highlight chips) and stacked fractions. */
export function richText(s: string, tag: 'b' | 'u' = 'b'): string {
  return mathRuns(s)
    .map((r) => (r.highlight ? `<${tag}>${mathHtml(r.parts)}</${tag}>` : mathHtml(r.parts)))
    .join('');
}

/** Inline SVG icons (stroke = currentColor, so a heading's colour colours its icon). */
const ICON = {
  check: '<svg class="ic" viewBox="0 0 16 16" width="15" height="15"><path d="M2.5 8.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  cross: '<svg class="ic" viewBox="0 0 16 16" width="14" height="14"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  bulb: '<svg class="ic" viewBox="0 0 16 16" width="15" height="15"><path d="M8 1.8a4.3 4.3 0 0 0-2.4 7.9c.4.3.6.7.6 1.1v.5h3.6v-.5c0-.4.2-.8.6-1.1A4.3 4.3 0 0 0 8 1.8zM6.4 13.2h3.2M7 14.7h2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  alert: '<svg class="ic" viewBox="0 0 16 16" width="15" height="15"><circle cx="8" cy="8" r="6.8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.3v4.6M8 11.1v.9" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  eye: '<svg class="ic" viewBox="0 0 16 16" width="14" height="14"><circle cx="8" cy="8" r="6.8" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>',
};

/** Colours from the guide. `bw` maps every colour to a grey (status still shows by ✓/✗ and stripes). */
const PALETTE: Record<PrintMode, Record<string, string>> = {
  color: {
    ink: '#3E2415', ink2: '#4A3020', muted: '#5A3E2A', line: '#A98B6E', line2: '#C2A27F', line3: '#E3CFA8',
    cream: '#FFF0C8', honey: '#FFD45E', cream2: '#FFF7E2',
    chip: '#CDE9FB', sky: '#2F8FCB', lilac: '#7B5CC4', lilacBg: '#ECE4FB', peach: '#FFD3B8', orange: '#E07020',
    green: '#2E9B47', greenHi: '#CDEFC6', red: '#D9534F', redHi: '#FFD6D6', img: 'none',
  },
  bw: {
    ink: '#111111', ink2: '#333333', muted: '#444444', line: '#999999', line2: '#AAAAAA', line3: '#DDDDDD',
    cream: '#EDEDED', honey: '#DCDCDC', cream2: '#F1F1F1',
    chip: '#DCDCDC', sky: '#111111', lilac: '#111111', lilacBg: '#F1F1F1', peach: '#DCDCDC', orange: '#111111',
    green: '#111111', greenHi: '#DCDCDC', red: '#111111', redHi: '#EDEDED', img: 'grayscale(1) contrast(1.05)',
  },
};

function css(mode: PrintMode, a: PrintAssets): string {
  const p = PALETTE[mode];
  const vars = Object.entries(p)
    .map(([k, v]) => `--${k}:${v}`)
    .join(';');
  return `
@font-face{font-family:Sarabun;font-weight:400;src:url("${a.fonts.sarabun400}")}
@font-face{font-family:Sarabun;font-weight:700;src:url("${a.fonts.sarabun700}")}
@font-face{font-family:'Space Grotesk';font-weight:700;src:url("${a.fonts.grotesk700}")}
@page{size:A4;margin:0}
:root{${vars}}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:15px/1.62 Sarabun,sans-serif;color:var(--ink)}
img{filter:var(--img)}
.pg{width:794px;height:1123px;padding:42px 52px 34px;display:flex;flex-direction:column;overflow:hidden;position:relative;background:#fff;break-after:page;page-break-after:always}
.pg:last-child{break-after:auto;page-break-after:auto}
.top{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}
.logo{height:34px;display:block}
.meta{font-size:12.5px;color:var(--ink2)}
.main{flex:1;display:flex;flex-direction:column;min-height:0}
.main>.u+.u{margin-top:14px}
.ft{display:flex;justify-content:space-between;gap:12px;font-size:11px;color:var(--muted);padding-top:9px;margin-top:12px;border-top:1px solid var(--line)}
.ic{vertical-align:-2px;flex:none}
h1,h2{font-family:'Space Grotesk',Sarabun,sans-serif}
h1{font-size:29px;line-height:1.2}
h2{font-size:18px;line-height:1.35}
h3{font-size:13.5px;font-weight:700;display:flex;align-items:center;gap:6px;margin-bottom:2px}
b{font-weight:700}
f-r{display:inline-flex;flex-direction:column;vertical-align:middle;position:relative;top:-.06em;margin:0 2px;font-size:.84em;line-height:1.18;text-align:center;white-space:nowrap}
f-t,f-b{display:block;padding:0 2px}f-t{border-bottom:1.2px solid currentColor}
u{text-decoration:none;background:var(--chip);border-radius:5px;padding:0 5px}
.hero{border-radius:20px;background:var(--cream);padding:16px 22px;display:flex;align-items:center;justify-content:space-between;gap:16px}
.hero .tg{display:inline-block;border:1.5px solid var(--ink);border-radius:99px;padding:0 12px;font-size:12px;margin-bottom:6px;background:#fff}
.hero .sub{font-size:14.5px;color:var(--ink2);margin-top:2px}
.hero img{height:92px;width:92px;margin:-8px 0 -10px;object-fit:contain}
.sect>*+*{margin-top:10px}
.p b{background:linear-gradient(transparent 58%,var(--peach) 58%);padding:0 2px}
.fm{border:2.2px solid var(--ink);border-radius:16px;padding:16px 110px;text-align:center;position:relative;min-height:84px;display:flex;flex-direction:column;justify-content:center}
.fm h3{justify-content:center;font-weight:600;font-size:12px;color:var(--sky)}
.fm p{font:700 20px/1.45 'Space Grotesk',Sarabun}
.fm img{position:absolute;right:26px;bottom:6px;height:74px;width:74px;object-fit:contain}
.ex{background:var(--cream2);border-radius:14px;padding:10px 16px}
.ex .lb{display:inline-block;font-size:12px;font-weight:700;background:var(--honey);border-radius:99px;padding:0 10px;margin-bottom:3px}
.ex .gl{font-size:13.5px;color:var(--ink2)}
.tip{display:flex;gap:10px;align-items:baseline}
.tip h3{white-space:nowrap;margin:0;color:var(--sky)}
.trap{display:flex;gap:10px;align-items:baseline;border:1.5px dashed var(--red);border-radius:14px;background:var(--redHi);padding:10px 14px}
.trap h3{white-space:nowrap;margin:0;color:var(--red)}
.steps{list-style:none;display:flex;flex-direction:column;gap:8px}
.steps li{padding-left:40px;position:relative}
.steps li i{position:absolute;left:0;top:-1px;width:27px;height:27px;border-radius:50%;background:var(--ink);color:#fff;font:700 13px/27px 'Space Grotesk';text-align:center;font-style:normal}
table{width:100%;border-collapse:collapse;font-size:14px}
th{text-align:left;padding:8px;border-bottom:1.6px solid var(--ink)}
td{padding:8px;border-bottom:1px solid var(--line2)}
.next{display:flex;justify-content:space-between;align-items:center;background:var(--cream);border-radius:14px;padding:6px 20px;font-weight:700;font-size:15px;gap:12px;margin-top:14px}
.next img{height:58px;width:58px;margin:-8px 0;object-fit:contain}
.next em{font-style:normal;font-weight:400;font-size:13px;margin-left:auto}
.score{display:flex;gap:22px;align-items:flex-end;padding:4px 0 0;font-size:13.5px}
.score span{display:flex;gap:6px;align-items:flex-end;white-space:nowrap}
.score span:first-child{flex:1.6}.score span:nth-child(2),.score span:last-child{flex:1}
.score i{flex:1;border-bottom:1.3px solid var(--ink);height:22px;display:block;min-width:50px}
.gl0{font-weight:700;font-size:15px;line-height:1.4}
.q{display:flex;flex-direction:column;gap:2px;line-height:1.45;padding-bottom:14px;border-bottom:1px solid var(--line2)}
.q>p{font-weight:600}
.q>p span{font:700 15px 'Space Grotesk',Sarabun;margin-right:6px}
.ch{list-style:none;display:grid;grid-template-columns:1fr 1fr;gap:1px 16px;padding-left:22px}
.ch.one{grid-template-columns:1fr}
.ch li{display:flex;gap:6px}
.ch .b{font-weight:700;flex:none}
.pill{background:var(--cream);border-radius:99px;display:flex;align-items:center;gap:14px;padding:8px 22px}
.h5{display:flex;align-items:center;gap:12px;margin-bottom:6px}
.h5 .n{font:700 22px 'Space Grotesk',Sarabun}
.h5 .qt{flex:1;font-size:13.5px;color:var(--ink2);line-height:1.35}
.h5 .ans{white-space:nowrap;background:var(--honey);border-radius:99px;padding:2px 14px;font-weight:700;font-size:14px;max-width:46%;overflow:hidden;text-overflow:ellipsis}
.an h4{font-size:13.5px;font-weight:700;display:flex;align-items:center;gap:6px;margin:6px 0 3px}
.an h4.th{color:var(--sky)}.an h4.wy{color:var(--red)}
.an ol{list-style:none;display:flex;flex-direction:column;gap:4px;font-size:14.5px}
.an ol li{padding-left:22px;position:relative}
.an ol li i{position:absolute;left:0;font-weight:700;font-style:normal}
.an .ex1{font-size:14.5px}
.an.sep{padding-bottom:14px;border-bottom:1px solid var(--line2)}
.wl{display:flex;flex-direction:column;font-size:13.5px;margin-top:4px}
.wl .r{display:grid;grid-template-columns:20px 200px 1fr;gap:6px;align-items:baseline;padding:5px 8px;border-top:1px solid var(--line3);line-height:1.4}
.wl .r:first-child{border-top:0}
.wl .r .x{font-weight:600}
.wl .r.ok{background:var(--honey);border-radius:8px;font-weight:700;border-top:0}
.wl .r.ok .c{color:var(--green)}
.wl .r.no{background:repeating-linear-gradient(135deg,#fff 0 6px,var(--cream) 6px 7px)}
.wl .r.no .c{color:var(--red)}
.wl.nowhy .r{grid-template-columns:20px 1fr}
.rv{background:var(--cream);border-radius:16px;padding:14px 22px;display:flex;align-items:center;gap:14px}
.rv>div{flex:1}
.rv h3.ok{color:var(--green)}
.rv .pts{display:flex;flex-direction:column;gap:3px;font-size:14px;margin-top:6px}
.rv img{height:120px;width:120px;object-fit:contain}
.bar{position:sticky;top:0;z-index:9;display:flex;gap:12px;align-items:center;justify-content:center;padding:10px;background:#fff7e2;border-bottom:1px solid #e3cfa8;font:14px Sarabun,sans-serif}
.bar button{font:700 14px Sarabun,sans-serif;padding:8px 18px;border-radius:99px;border:1.5px solid #3E2415;background:#FFD45E;cursor:pointer}
#src{position:absolute;left:-10000px;top:0;width:690px}
@media screen{body{background:#e9e6df}.pg{margin:16px auto;box-shadow:0 2px 12px rgba(0,0,0,.12)}}
@media print{.bar{display:none}.pg{margin:0;box-shadow:none}}
`;
}

/** The plain version: key words stay bold, without the highlighter behind them. */
const PLAIN_CSS = '.p b{background:none;padding:0}u{background:none;padding:0;font-weight:700}';

/* ---------- units: the pieces the page script packs into pages ---------- */

type Group = 'lesson' | 'questions' | 'answers';

export interface PrintUnit {
  html: string;
}

function blockHtml(b: LessonBlock, bee: { formula: boolean }, assets: PrintAssets): string {
  switch (b.type) {
    case 'paragraph':
      return `<p class="p">${richText(b.text)}</p>`;
    case 'diagram': {
      const safeSvg = sanitizeSafeSvg(b.svg.wide);
      const calc = (b.calc ?? []).map((l) => `<p class="p">${richText(l)}</p>`).join('');
      return `<div class="dg" role="img" aria-label="${escapeHtml(b.alt)}">${safeSvg ?? ''}${calc}</div>`;
    }
    case 'formula': {
      const img = bee.formula ? `<img src="${escapeHtml(assets.bees.point)}" alt="">` : '';
      bee.formula = false;
      return `<div class="fm"><h3>สูตร</h3><p>${richText(b.text, 'u')}</p>${img}</div>`;
    }
    case 'example':
      return `<div class="ex">${b.label ? `<span class="lb">${escapeHtml(b.label)}</span>` : ''}<div>${richText(b.text)}</div>${
        b.gloss ? `<div class="gl">${richText(b.gloss)}</div>` : ''
      }</div>`;
    case 'tip':
      return `<div class="tip"><h3>${ICON.eye} ทริก</h3><p>${richText(b.text.replace(/^\s*ทริก\s*[:：]\s*/, ''))}</p></div>`;
    case 'trap':
      return `<div class="trap"><h3>${ICON.alert} จุดระวัง</h3><p>${richText(b.text.replace(/^\s*(จุดระวัง|ข้อควรระวัง|กับดัก|ระวัง)\s*[:：!！]?\s*/, ''))}</p></div>`;
    case 'list':
      return `<ol class="steps">${b.items.map((t, i) => `<li><i>${i + 1}</i>${richText(t)}</li>`).join('')}</ol>`;
    case 'table':
      return `<table><thead><tr>${b.header.map((h) => `<th>${richText(h)}</th>`).join('')}</tr></thead><tbody>${b.rows
        .map((r) => `<tr>${r.map((c) => `<td>${richText(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`;
  }
}

/** The lesson page units: hero, then each section (title kept with its first block; later blocks may split off). */
function lessonUnits(l: PrintLesson, a: PrintAssets): PrintUnit[] {
  const d = l.doc;
  const units: PrintUnit[] = [
    {
      html: `<div class="hero"><div>${d.kicker ? `<span class="tg">${escapeHtml(d.kicker)}</span>` : ''}<h1>${escapeHtml(d.title)}</h1><p class="sub">${richText(
        d.subtitle,
      )}</p></div><img src="${escapeHtml(a.bees.ready)}" alt=""></div>`,
    },
  ];
  const bee = { formula: true };
  for (const s of d.sections) {
    const blocks = s.blocks.map((b) => blockHtml(b, bee, a));
    // A section is one unit when it fits; the page script splits it at the data-split marks if not.
    units.push({ html: `<div class="sect" data-split><h2>${escapeHtml(s.title)}</h2>${blocks.map((b) => `<div class="blk">${b}</div>`).join('')}</div>` });
  }
  return units;
}

/** One question with its choices (two columns, or one when a choice is long). */
export function questionHtml(q: { prompt: string; choices: string[] }, n: number): string {
  const one = q.choices.some((c) => c.length > 34) ? ' one' : '';
  return `<div class="q"><p><span>${n}.</span>${richText(q.prompt)}</p><ol class="ch${one}">${q.choices
    .map((c, j) => `<li><span class="b">${CHOICE_LABELS[j] ?? j + 1}.</span>${richText(c)}</li>`)
    .join('')}</ol></div>`;
}

function questionUnits(l: PrintLesson): PrintUnit[] {
  const units: PrintUnit[] = [
    {
      html: '<div class="score"><span>วันที่ <i></i></span><span>เวลาที่ใช้ <i></i> นาที</span><span>คะแนน <i></i> / ' + l.questions.length + '</span></div>',
    },
    { html: `<p class="gl0">ลองทำ ${l.questions.length} ข้อ : เลือกคำตอบที่ถูกต้องที่สุด</p>` },
  ];
  l.questions.forEach((q, i) => {
    units.push({ html: questionHtml(q, i + 1) });
  });
  return units;
}

function answerUnits(l: PrintLesson, a: PrintAssets): PrintUnit[] {
  for (const q of l.questions) {
    if (!Number.isInteger(q.answerIndex) || q.answerIndex < 0 || q.answerIndex >= q.choices.length) {
      throw new Error(`invalid answerIndex for question ${q.id}: ${q.answerIndex}`);
    }
  }
  const short = l.questions.map((q, i) => `${i + 1}. <b>${CHOICE_LABELS[q.answerIndex] ?? q.answerIndex + 1}</b>`).join(' &nbsp; ');
  const units: PrintUnit[] = [
    { html: '<p class="gl0">เฉลยละเอียด : ตอบ + วิธีคิด + ดูทุกตัวเลือก</p>' },
    { html: `<div class="pill"><b>เฉลยย่อ</b><span>${short}</span></div>` },
  ];
  l.questions.forEach((q, i) => {
    const label = (j: number) => `${CHOICE_LABELS[j] ?? j + 1}. ${richText(q.choices[j] ?? '')}`;
    const think = q.steps?.length
      ? `<ol>${q.steps.map((s, k) => `<li><i>${k + 1})</i>${richText(s, 'u')}</li>`).join('')}</ol>`
      : q.explanation
        ? `<p class="ex1">${richText(q.explanation, 'u')}</p>`
        : '';
    const why = q.wrongWhy && Object.keys(q.wrongWhy).length > 0;
    const rows = q.choices
      .map((_, j) => {
        const ok = j === q.answerIndex;
        const reason = why ? `<span>${ok ? 'คำตอบที่ถูก' : richText(q.wrongWhy?.[String(j)] ?? '')}</span>` : '';
        return `<div class="r ${ok ? 'ok' : 'no'}"><span class="c">${ok ? ICON.check : ICON.cross}</span><span class="x">${label(j)}</span>${reason}</div>`;
      })
      .join('');
    units.push({
      html: `<div class="an sep"><div class="h5"><span class="n">${i + 1}.</span><span class="qt">${richText(q.prompt)}</span><span class="ans">ตอบ ${label(
        q.answerIndex,
      )}</span></div>${think ? `<h4 class="th">${ICON.bulb} วิธีคิด</h4>${think}` : ''}<h4 class="${why ? 'wy' : ''}">${ICON.alert} ${
        why ? 'ทำไมข้ออื่นผิด' : 'ทุกตัวเลือก'
      }</h4><div class="wl${why ? '' : ' nowhy'}">${rows}</div></div>`,
    });
  });
  const n = l.questions.length;
  const scoreLines =
    n >= 3
      ? [
          `${n} ข้อ → เยี่ยมมาก ไปบทถัดไปได้เลย`,
          `${n - 2}–${n - 1} ข้อ → อ่านวิธีคิดข้อที่ผิดอีกรอบ`,
          `0–${n - 3} ข้อ → กลับไปอ่านบทเรียนหน้าแรก แล้วลองใหม่`,
        ]
      : n === 2
        ? [
            '2 ข้อ → เยี่ยมมาก ไปบทถัดไปได้เลย',
            '1 ข้อ → อ่านวิธีคิดข้อที่ผิดอีกรอบ',
            '0 ข้อ → กลับไปอ่านบทเรียนหน้าแรก แล้วลองใหม่',
          ]
        : n === 1
          ? [
              '1 ข้อ → เยี่ยมมาก ไปบทถัดไปได้เลย',
              '0 ข้อ → กลับไปอ่านบทเรียนหน้าแรก แล้วลองใหม่',
            ]
          : [];
  if (scoreLines.length) {
    units.push({
      html: `<div class="rv"><div><h3 class="ok">${ICON.check} ทำถูกกี่ข้อ?</h3><div class="pts">${scoreLines
        .map((line) => `<span>${line}</span>`)
        .join('')}</div></div><img src="${escapeHtml(a.bees['thumbs-up'])}" alt=""></div>`,
    });
  }
  return units;
}

/** The strip at the bottom of a page that continues, per group: [label when the group goes on, label at its end]. */
const STRIPS: Record<Group, { bee: PrintBee; more: string; end: (l: PrintLesson) => string | null }> = {
  lesson: { bee: 'hold-pencil', more: 'บทเรียนต่อ', end: (l) => `ลองทำ ${l.questions.length} ข้อ` },
  questions: { bee: 'review', more: 'ลองทำต่อ', end: () => 'ดูเฉลยละเอียด' },
  answers: { bee: 'review', more: 'เฉลยละเอียดต่อ', end: () => null },
};

/**
 * The page script: packs each group's units into A4 pages, top to bottom, moving a unit that
 * does not fit to the next page whole; a section taller than a page splits between its blocks.
 * Every page but a group's last ends with the group's "more" strip; a group's last page ends with
 * its "end" strip (if any). Then fills in the page numbers and opens the print dialog.
 */
const PAGINATE_SCRIPT = `
(function(){
  var src=document.getElementById('src');var out=document.getElementById('pages');
  var tpl=document.getElementById('pgtpl').content.firstElementChild;
  function mkPage(meta){var p=tpl.cloneNode(true);p.querySelector('.meta').textContent=meta;p.querySelector('.fm0').textContent='BeeReady · '+meta;out.appendChild(p);return p;}
  function strip(g,label){var d=document.createElement('div');d.className='next';var im=document.createElement('img');im.src=g.getAttribute('data-bee');im.alt='';var sp=document.createElement('span');sp.textContent=label;var em=document.createElement('em');em.textContent='พลิกหน้า →';d.appendChild(im);d.appendChild(sp);d.appendChild(em);return d;}
  var groups=src.querySelectorAll('.grp');
  for(var gi=0;gi<groups.length;gi++){
    var g=groups[gi];var meta=g.getAttribute('data-meta');var more=g.getAttribute('data-more');var end=g.getAttribute('data-end');
    var units=[];var kids=g.children;for(var k=0;k<kids.length;k++)units.push(kids[k]);
    var page=mkPage(meta);var main=page.querySelector('.main');
    var stripH=0;(function(){var s=main.appendChild(strip(g,'x'));stripH=s.getBoundingClientRect().height+14;main.removeChild(s);})();
    var avail=main.getBoundingClientRect().height;
    function used(){var last=main.lastElementChild;if(!last)return 0;return last.getBoundingClientRect().bottom-main.getBoundingClientRect().top;}
    function fits(el,reserve){main.appendChild(el);var ok=used()<=avail-reserve+0.5;return ok;}
    function newPage(){main.appendChild(strip(g,more));page=mkPage(meta);main=page.querySelector('.main');}
    var queue=units.slice();
    while(queue.length){
      var u=queue.shift();u.classList.add('u');
      var reserve=stripH; /* room for a strip is always kept: the page either continues or ends the group with one */
      if(!end&&queue.length===0)reserve=0;
      if(fits(u,reserve))continue;
      main.removeChild(u);
      var blocks=u.hasAttribute('data-split')?u.querySelectorAll(':scope>.blk'):[];
      if(blocks.length>1){
        /* Split a long section between blocks: as many blocks as fit stay with the title. */
        var head=u.cloneNode(true);var hb=head.querySelectorAll(':scope>.blk');for(var r=hb.length-1;r>=0;r--)head.removeChild(hb[r]);
        var placed=0;
        main.appendChild(head);head.classList.add('u');
        for(var b=0;b<blocks.length;b++){head.appendChild(blocks[b].cloneNode(true));if(used()>avail-reserve+0.5){head.removeChild(head.lastElementChild);break;}placed++;}
        if(placed===0){if(main.children.length===1){head.appendChild(blocks[0].cloneNode(true));placed=1;}else{main.removeChild(head);}}
        if(placed>0&&placed<blocks.length){
          var rest=u.cloneNode(true);var rh=rest.querySelector(':scope>h2');if(rh)rest.removeChild(rh);
          var rb=rest.querySelectorAll(':scope>.blk');for(var x=0;x<placed;x++)rest.removeChild(rb[x]);
          newPage();queue.unshift(rest);continue;
        }
        if(placed===blocks.length)continue;
      }
      if(main.children.length===0){main.appendChild(u);continue;} /* taller than a page: keep it, nothing better */
      newPage();queue.unshift(u);
    }
    if(end)main.appendChild(strip(g,end));
  }
  var pages=out.querySelectorAll('.pg');
  for(var i=0;i<pages.length;i++){var n=pages[i].querySelector('.pn');if(n)n.textContent='หน้า '+(i+1);}
  src.parentNode.removeChild(src);
  document.documentElement.setAttribute('data-ready','1');
})();
`;

/** Waits for fonts and pictures, then paginates (sizes must be final) and prints. */
function bootScript(autoPrint: boolean, sheetScript = ''): string {
  return `
(function(){
  function imgs(){return Array.prototype.map.call(document.images,function(im){return im.complete?Promise.resolve():new Promise(function(r){im.onload=im.onerror=r;});});}
  var fonts=document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve();
  var guard=new Promise(function(r){setTimeout(r,8000);});
  Promise.race([Promise.all([fonts].concat(imgs())),guard]).then(function(){
    ${PAGINATE_SCRIPT}
    ${sheetScript}
    ${autoPrint ? 'setTimeout(function(){window.print();},300);' : ''}
  });
})();`;
}

/** One run of units on its own pages: page heading, the strip on a page that goes on, and the last strip (if any). */
export function printGroup(g: { meta: string; more: string; end?: string | null; bee: string; units: PrintUnit[] }): string {
  return `<div class="grp" data-meta="${escapeHtml(g.meta)}" data-more="${escapeHtml(g.more)}"${g.end ? ` data-end="${escapeHtml(g.end)}"` : ''} data-bee="${escapeHtml(
    g.bee,
  )}">${g.units.map((u) => u.html).join('')}</div>`;
}

/**
 * The document around the pages: styles, the screen-only bar, the page template and the page script.
 * `sheets` are ready-made A4 pages (answer sheets) that go after the paginated ones as they are;
 * `sheetScript` runs once those are in place.
 */
export function printDocument(o: PrintOptions & { title: string; groups: string[]; extraCss?: string; sheets?: string; sheetScript?: string }): string {
  const a = safeAssets(o.assets);
  const name = escapeHtml(o.userName.trim() || 'ผู้ใช้ BeeReady');
  const page = `<div class="pg"><div class="top"><img class="logo" src="${escapeHtml(a.logo)}" alt="BeeReady"><span class="meta"></span></div><div class="main"></div><div class="ft"><span class="fm0">BeeReady</span><span class="pn"></span><span>ใช้ส่วนตัวสำหรับ ${name}</span></div></div>`;
  return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=820"><title>${escapeHtml(o.title)}</title><style>${css(
    o.mode,
    a,
  )}${o.highlight === false ? PLAIN_CSS : ''}${o.extraCss ?? ''}</style></head><body><div class="bar"><span>${o.mode === 'color' ? 'ฉบับสี' : 'ฉบับขาวดำ'} · A4</span><button type="button" onclick="window.print()">พิมพ์ / บันทึกเป็น PDF</button></div><template id="pgtpl">${page}</template>${
    o.sheets ? `<template id="sheets">${o.sheets}</template>` : ''
  }<div id="pages"></div><div id="src">${o.groups.join('')}</div><script>${bootScript(o.autoPrint !== false, o.sheetScript)}</script></body></html>`;
}

/** The whole printable document for one or more lessons (the whole set prints every lesson in order). */
export function renderPrintHtml(lessons: PrintLesson[], o: PrintOptions): string {
  const a = safeAssets(o.assets);
  const title = o.title ?? (lessons.length === 1 ? `BeeReady · ${lessons[0]!.doc.title}` : 'BeeReady · บทเรียนทั้งชุด');
  const groups: string[] = [];
  for (const l of lessons) {
    const meta = [l.doc.kicker, l.doc.title].filter(Boolean).join(' · ');
    const add = (g: Group, units: PrintUnit[]) => groups.push(printGroup({ meta, more: STRIPS[g].more, end: STRIPS[g].end(l), bee: a.bees[STRIPS[g].bee], units }));
    add('lesson', lessonUnits(l, a));
    add('questions', questionUnits(l));
    add('answers', answerUnits(l, a));
  }
  return printDocument({ ...o, title, groups });
}
