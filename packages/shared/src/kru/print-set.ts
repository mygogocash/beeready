/**
 * A practice set on paper: the question paper (the locked A4 print templates of print.ts) and the
 * 2B-pencil answer sheet (กระดาษคำตอบ). Neither holds an answer: the learner
 * taps the answers into the set afterwards and gets the score and เฉลย there.
 *
 * Answer sheet: at most 20 questions print as two half-A4 sheets to cut apart, at most 60 as three
 * columns of 20, more as four columns of 25 (a full set of 50/25/25 then has whole columns per
 * subject). The black squares and edge marks line up with the rows, as on a real machine-read sheet.
 */
import type { Question } from '../content';
import type { KruSetKind } from './catalog';
import { CHOICE_LABELS, type PrintOptions, type PrintUnit, escapeHtml, printDocument, printGroup, questionHtml, richText } from './print';

/** Questions `from` to `to` (1-based, inclusive) of one subject. */
export interface PrintSection {
  title: string;
  from: number;
  to: number;
}

export interface PrintSet {
  id: string;
  kind: KruSetKind;
  title: string;
  partTitle: string;
  questions: Question[];
  /** The subjects in question order; empty when the subjects are mixed or there is only one. */
  sections: PrintSection[];
}

/** Which papers to print. */
export interface PrintSetParts {
  questions: boolean;
  sheet: boolean;
}

export interface PrintSetOptions extends PrintOptions {
  parts: PrintSetParts;
  /** The set's address without "https://", printed on the sheet: where to enter the answers. */
  setUrl?: string;
}

/** One section per subject, or none when a subject comes back after another (mixed order) or is alone. */
export function printSections(questions: { subjectId: string }[], titleOf: (subjectId: string) => string | undefined): PrintSection[] {
  const out: (PrintSection & { id: string })[] = [];
  questions.forEach((q, i) => {
    const last = out[out.length - 1];
    if (last?.id === q.subjectId) last.to = i + 1;
    else out.push({ id: q.subjectId, title: titleOf(q.subjectId) ?? '', from: i + 1, to: i + 1 });
  });
  const mixed = new Set(out.map((s) => s.id)).size !== out.length;
  if (out.length < 2 || mixed || out.some((s) => !s.title)) return [];
  return out.map(({ title, from, to }) => ({ title, from, to }));
}

/* ---------- question paper ---------- */

function sourceHtml(q: Question): string {
  const t = q.table;
  const table = t
    ? `${t.caption ? `<p class="cap">${escapeHtml(t.caption)}</p>` : ''}<table><thead><tr>${t.header.map((h) => `<th>${richText(h)}</th>`).join('')}</tr></thead><tbody>${t.rows
        .map((r) => `<tr>${r.map((c) => `<td>${richText(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`
    : '';
  return `${q.passage ? `<div class="ex">${richText(q.passage)}</div>` : ''}${table}`;
}

function paperUnits(s: PrintSet, withSheet: boolean): PrintUnit[] {
  const n = s.questions.length;
  const units: PrintUnit[] = [];
  // Date, time and score are on the answer sheet when that is printed too.
  if (!withSheet) units.push({ html: `<div class="pill"><div class="score"><span>วันที่ <i></i></span><span>เวลาที่ใช้ <i></i> นาที</span><span>คะแนน <i></i> / ${n}</span></div></div>` });
  units.push({ html: `<p class="gl0">ข้อสอบ ${n} ข้อ : เลือกคำตอบที่ถูกต้องที่สุด</p>` });
  let shown = '';
  s.questions.forEach((q, i) => {
    const sec = s.sections.find((x) => x.from === i + 1);
    const head = sec ? `<h2>${escapeHtml(sec.title)} ข้อ ${sec.from}–${sec.to}</h2>` : '';
    // A passage or table shared by the next questions prints once, above the first of them.
    const source = sourceHtml(q);
    let src = '';
    if (source && source !== shown) {
      let last = i;
      while (last + 1 < n && sourceHtml(s.questions[last + 1]!) === source) last++;
      src = `${last > i ? `<p class="for">ใช้ตอบข้อ ${i + 1}–${last + 1}</p>` : ''}${source}`;
    }
    shown = source;
    units.push({ html: `<div class="sq">${head}${src}${questionHtml(q, i + 1)}</div>` });
  });
  return units;
}

/* ---------- answer sheet ---------- */

const SHEET_CSS = `
.sq{white-space:pre-line}.sq>*+*{margin-top:8px}.sq table,.sq ol{white-space:normal}.sq h2{padding-top:4px}
.sq .for,.sq .cap{font-size:13.5px;font-weight:700}
.main .pill .score{flex:1;padding:0}
.blank{margin:auto;color:var(--muted);font-size:13.5px}
.as{width:794px;height:1122px;position:relative;overflow:hidden;background:#fff;font:14px/1.5 Sarabun,sans-serif;break-after:page;page-break-after:always;--soft:var(--line)}
.as:last-child{break-after:auto;page-break-after:auto}
.as .sh{position:relative;height:100%;padding:36px 52px 30px 60px;display:flex;flex-direction:column}
.as.two .sh{height:561px;padding:32px 52px 20px 60px}
.as.two .sh+.sh{border-top:1.3px dashed var(--line)}
.as .cr{position:absolute;width:12px;height:12px;background:#111}
.as .tk{position:absolute;left:26px;width:15px;height:5px;background:#111}
.as .hd{display:flex;justify-content:space-between;align-items:center;height:42px}
.as .hd img{height:34px}
.as .hd div{text-align:right;line-height:1.25}
.as .hd h1{font-size:22px}
.as .hd p{font-size:13px}
.as .info{display:flex;gap:26px;margin-top:14px}
.as .f{flex:1;display:flex;flex-direction:column;justify-content:space-between}
.as .f p{display:flex;align-items:flex-end;gap:8px;white-space:nowrap}
.as .f i{flex:1;border-bottom:1.2px solid var(--line2);height:24px}
.as .dg{text-align:center}
.as .dg h3{display:block;font-size:12.5px;line-height:1.3;margin-bottom:4px}
.as .bx{display:flex}
.as .bx s{width:19px;height:22px;border:1.1px solid var(--soft);margin-left:-1.1px}
.as .bx s:first-child{margin-left:0}
.as .dr{display:flex;margin-top:2px}
.as .o{display:inline-flex;align-items:center;justify-content:center;border:1.1px solid var(--soft);border-radius:50%;color:var(--muted);background:#fff;flex:none;width:17px;height:17px;font-size:10.5px;line-height:1}
.as .dr .o{width:13.6px;height:13.6px;margin:0 2.15px;font-size:8.5px}
.as .o.on{background:#2b2b2b;border-color:#2b2b2b;color:transparent}
.as .o.hf{background:linear-gradient(90deg,#2b2b2b 50%,#fff 50%)}
.as .how{display:flex;align-items:center;gap:14px;background:var(--cream);border-radius:14px;padding:8px 20px 8px 14px;margin-top:14px}
.as .how>img{height:58px;width:58px;margin:-4px 0;object-fit:contain}
.as .how ul{list-style:none;flex:1;font-size:13px;line-height:1.55;white-space:nowrap}
.as .eg{display:grid;grid-template-columns:auto auto;gap:5px 22px}
.as .eg div{display:flex;align-items:center;gap:5px;font-size:12.5px;line-height:1;font-weight:700}
.as .eg .ok{color:var(--green)}.as .eg .no{color:var(--red)}
.as .eg svg{display:block;margin-left:-22px}
.as .grid{display:flex;margin-top:14px}
.as.two .grid{margin-top:20px}
.as .sub+.sub{border-left:1.2px solid var(--line2)}
.as .sub h2{font:700 14px/22px Sarabun,sans-serif;text-align:center;margin-bottom:6px}
.as .cols{display:flex}
.as .co{flex:1;display:flex;flex-direction:column;align-items:center}
.as .rw{display:flex;align-items:center;height:var(--rh)}
.as .rw:nth-child(5n):not(:last-child){margin-bottom:7px}
.as .rw em{font:700 12.5px/1 'Space Grotesk',Sarabun;width:26px;text-align:right;margin-right:9px}
.as .rw .o{margin:0 var(--g)}
.as .sc{display:flex;align-items:center;gap:20px;background:var(--cream);border-radius:99px;padding:8px 24px;margin-top:14px;font-size:13.5px}
.as.two .sc{margin-top:18px}
.as .sc span{display:flex;align-items:flex-end;gap:6px;white-space:nowrap;flex:1}
.as .sc i{flex:1;border-bottom:1.3px solid var(--ink);height:22px;min-width:26px}
.as .sc.k{justify-content:space-between;gap:0}
.as .sc.k span{flex:none}.as .sc.k i{flex:none;width:54px}
.as .sc .t{font-weight:700}
.as .ft{margin-top:auto;padding-top:8px}
@media screen{.as{margin:16px auto;box-shadow:0 2px 12px rgba(0,0,0,.12)}}
@media print{.as{margin:0;box-shadow:none}}
`;

/**
 * Puts the sheets after the question pages and draws an edge mark beside every bubble row. After an
 * odd number of question pages a blank page comes first, so two-sided printing never puts the
 * answer sheet on the back of the last questions.
 */
const SHEET_SCRIPT = `
(function(){
  var out=document.getElementById('pages');
  var n=out.querySelectorAll('.pg').length;
  if(n%2){var b=document.getElementById('pgtpl').content.firstElementChild.cloneNode(true);var t=document.createElement('p');t.className='blank';t.textContent='หน้านี้เว้นว่างไว้ เพื่อให้กระดาษคำตอบแยกแผ่นเมื่อพิมพ์สองหน้า';b.querySelector('.main').appendChild(t);b.querySelector('.pn').textContent='หน้า '+(n+1);out.appendChild(b);}
  out.appendChild(document.getElementById('sheets').content);
  Array.prototype.forEach.call(out.querySelectorAll('.as .sh'),function(s){
    var top=s.getBoundingClientRect().top+s.clientTop;
    Array.prototype.forEach.call(s.querySelectorAll('.dg:last-child .dr,.sub:first-child .co:first-child .rw'),function(r){
      var b=r.getBoundingClientRect();var k=document.createElement('b');k.className='tk';k.style.top=(b.top+b.height/2-top-2.5)+'px';s.appendChild(k);
    });
  });
})();`;

const bubble = (t: string, cls = '') => `<span class="o${cls ? ` ${cls}` : ''}">${t}</span>`;

function digitsHtml(title: string, n: number): string {
  const rows = Array.from({ length: 10 }, (_, d) => `<div class="dr">${bubble(String(d)).repeat(n)}</div>`).join('');
  return `<div class="dg"><h3>${title}</h3><div class="bx">${'<s></s>'.repeat(n)}</div>${rows}</div>`;
}

function howHtml(bee: string, labels: string[]): string {
  const tick = '<svg width="17" height="17" viewBox="0 0 17 17"><path d="M3.5 9l3.5 4 7-10" fill="none" stroke="#2b2b2b" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const eg = (ok: boolean, text: string, marks: Record<number, string>) =>
    `<div class="${ok ? 'ok' : 'no'}">${labels.map((l, i) => marks[i] ?? bubble(l)).join('')}<span>&nbsp;${ok ? '✓' : '✗'} ${text}</span></div>`;
  const on = bubble('', 'on');
  return `<div class="how"><img src="${escapeHtml(bee)}" alt=""><ul><li>ใช้<b>ดินสอ 2B</b> ฝนให้ดำเต็มวง</li><li>เปลี่ยนใจ ให้ลบจนสะอาดก่อนฝนใหม่</li><li>ข้อละ 1 คำตอบ ไม่ขีดเขียนที่อื่น</li></ul><div class="eg">${eg(true, 'ถูก', { 1: on })}${eg(
    false,
    'ไม่เต็มวง',
    { 1: bubble('', 'hf') },
  )}${eg(false, 'ติ๊กแทนฝน', { 1: bubble('') + tick })}${eg(false, 'ฝน 2 ช่อง', { 1: on, 3: on })}</div></div>`;
}

const FIELD: Record<KruSetKind, string> = { full: 'วิชาเอก', subject: 'วิชา', lesson: 'บทเรียน' };
const KIND: Record<KruSetKind, string> = { full: 'ชุดเต็ม', subject: 'รายวิชา', lesson: 'ชุดฝึกรายบท' };

/** The sheet's questions `from` to `to` (one A4 page holds at most 100). */
function sheetHtml(s: PrintSet, from: number, to: number, o: PrintSetOptions): string {
  const n = to - from + 1;
  const total = s.questions.length;
  const two = total <= 20;
  const perCol = two ? 5 : n <= 60 ? 20 : 25;
  const labels = CHOICE_LABELS.slice(0, Math.max(4, ...s.questions.map((q) => q.choices.length)));
  const cols: [number, number][] = [];
  for (let a = from; a <= to; a += perCol) cols.push([a, Math.min(a + perCol - 1, to)]);
  const col = ([a, b]: [number, number]) =>
    `<div class="co">${Array.from({ length: b - a + 1 }, (_, i) => `<div class="rw"><em>${a + i}</em>${labels.map((l) => bubble(l)).join('')}</div>`).join('')}</div>`;
  // Subject headings only when every subject starts a new column.
  const heads = n === total && s.sections.length > 0 && s.sections.every((x) => (x.from - 1) % perCol === 0);
  const grid = heads
    ? s.sections
        .map((x) => cols.filter(([a]) => a >= x.from && a <= x.to))
        .map((cs, i) => `<div class="sub" style="flex:${cs.length}"><h2>${escapeHtml(s.sections[i]!.title)}</h2><div class="cols">${cs.map(col).join('')}</div></div>`)
        .join('')
    : cols.map((c) => `<div class="sub" style="flex:1">${col(c)}</div>`).join('');
  const blank = (label: string, max: number, cls = '') => `<span${cls ? ` class="${cls}"` : ''}>${escapeHtml(label)} <i></i> / ${max}</span>`;
  const score = heads
    ? `<div class="sc k">${s.sections.map((x) => blank(x.title, x.to - x.from + 1)).join('')}${blank('รวม', total, 't')}</div>`
    : `<div class="sc">${blank('คะแนน', total, 't')}<span>ข้อที่ต้องกลับไปอ่าน <i></i></span></div>`;
  const line = (...names: string[]) => `<p>${names.map((x) => `${x}<i></i>`).join('')}</p>`;
  const corners = ['left:26px;top:22px', 'right:26px;top:22px', 'left:26px;bottom:22px', 'right:26px;bottom:22px'].map((p) => `<b class="cr" style="${p}"></b>`).join('');
  const sub = s.kind === 'lesson' ? KIND.lesson : `${s.partTitle} ${KIND[s.kind]}`;
  const size = two ? '--rh:25px;--g:4.5px' : perCol === 20 ? '--rh:28.8px;--g:6px' : '--rh:21.9px;--g:4.5px';
  const one = `<div class="sh" style="${size}">${corners}<div class="hd"><img src="${escapeHtml(o.assets.logo)}" alt="BeeReady"><div><h1>กระดาษคำตอบ</h1><p>${escapeHtml(
    sub,
  )} ${total} ข้อ</p></div></div><div class="info"><div class="f">${line('ชื่อ–สกุล')}${line(FIELD[s.kind])}${line('วันที่')}${line('เริ่ม', 'เสร็จ')}${
    two ? '' : line('ลายมือชื่อ (ใช้ปากกา)')
  }</div>${digitsHtml('ชุดที่', 3)}${digitsHtml('เลขที่นั่งสอบ', 8)}</div>${two ? '' : howHtml(o.assets.bees['hold-pencil'], labels)}<div class="grid">${grid}</div>${score}<div class="ft"><span>${
    o.setUrl ? `ตรวจคะแนนที่ ${escapeHtml(o.setUrl)}` : 'BeeReady'
  }</span><span>กระดาษคำตอบสำหรับฝึกซ้อม ไม่ใช่เอกสารของหน่วยงานที่จัดสอบ</span></div></div>`;
  return `<div class="as${two ? ' two' : ''}">${two ? one + one : one}</div>`;
}

/** The printable document for one set: the question paper, the answer sheet, or both. */
export function renderSetPrintHtml(s: PrintSet, o: PrintSetOptions): string {
  const groups = o.parts.questions
    ? [printGroup({ meta: s.title, more: 'ข้อสอบต่อ', bee: o.assets.bees['hold-pencil'], units: paperUnits(s, o.parts.sheet) })]
    : [];
  const sheets: string[] = [];
  if (o.parts.sheet) for (let a = 1; a <= s.questions.length; a += 100) sheets.push(sheetHtml(s, a, Math.min(a + 99, s.questions.length), o));
  return printDocument({
    ...o,
    title: o.title ?? `BeeReady · ${s.title}`,
    groups,
    extraCss: SHEET_CSS,
    ...(sheets.length ? { sheets: sheets.join(''), sheetScript: SHEET_SCRIPT } : {}),
  });
}
