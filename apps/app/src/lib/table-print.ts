import { type PrintAssets, type PrintMode, escapeHtml, richText, safeAssets } from '@beeready/shared';

/** The word lists and flashcard tables on A4, in the look of the free vocabulary PDF: big, striped, one topic after another. */
export type PrintTable =
  | { kind: 'words'; title: string; groups: { title: string; words: { en: string; pos: string; th: string }[] }[] }
  | { kind: 'cards'; title: string; rows: { front: string; back: string; notes: string[] }[] };

const PER_COLUMN = 20;

export function renderTableHtml(t: PrintTable, mode: PrintMode, rawAssets: PrintAssets, userName: string): string {
  const a = safeAssets(rawAssets);
  const color = mode === 'color';
  const head = (sub: string) => `<div class="top"><img src="${escapeHtml(a.logo)}" alt=""><span>${escapeHtml(sub)}</span></div>`;
  const foot = (page = '') => `<footer><span>BeeReady by Formula L · ${escapeHtml(userName)}</span><span>${page}</span></footer>`;
  let body = '';
  if (t.kind === 'words') {
    const pages = t.groups.flatMap((g) => {
      const out: string[] = [];
      const of = Math.ceil(g.words.length / (PER_COLUMN * 2));
      for (let p = 0; p < of; p++) {
        // Shared evenly, so the last page is as full as the first.
        const rows = Math.ceil(g.words.length / of / 2);
        const col = (c: number) => {
          const from = (p * 2 + c) * rows;
          return `<ol style="grid-template-rows:repeat(${rows},1fr)">${g.words.slice(from, from + rows).map((w, i) => `<li><span class="n">${from + i + 1}</span><span class="en${w.en.length > 12 ? ' l' : ''}"><b>${escapeHtml(w.en)}</b> <i>${escapeHtml(w.pos)}</i></span><span class="th">${escapeHtml(w.th)}</span></li>`).join('')}</ol>`;
        };
        out.push(`${head(t.title)}<h1><mark>${escapeHtml(g.title)}</mark>${of > 1 ? `<small>${p + 1}/${of}</small>` : ''}</h1><div class="cols">${col(0)}${col(1)}</div>`);
      }
      return out;
    });
    body = pages.map((p, i) => `<section>${p}${foot(`${i + 1}/${pages.length}`)}</section>`).join('');
  } else {
    body = `<main>${head('แฟลชการ์ด')}<h1><mark>${escapeHtml(t.title)}</mark></h1><table><thead><tr><th>ข้อ</th><th>คำถาม</th><th>คำตอบ</th></tr></thead><tbody>${t.rows.map((r, i) => `<tr><td class="n">${i + 1}</td><td><b>${richText(r.front)}</b></td><td>${richText(r.back).replace(/\n/g, '<br>')}${r.notes.map((n) => `<small>${richText(n)}</small>`).join('')}</td></tr>`).join('')}</tbody></table>${foot()}</main>`;
  }
  const css = `@font-face{font-family:Sb;src:url("${a.fonts.sarabun400}")}@font-face{font-family:Sb;font-weight:700;src:url("${a.fonts.sarabun700}")}@font-face{font-family:Sg;font-weight:700;src:url("${a.fonts.grotesk700}")}
@page{size:A4;margin:${t.kind === 'words' ? 0 : '12mm 10mm'}}*{box-sizing:border-box;margin:0;padding:0}body{font:12pt/1.5 Sb;color:#2B1A10;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
section{width:210mm;height:296.5mm;padding:10mm 9mm 8mm;display:flex;flex-direction:column;break-after:page;overflow:hidden}section:last-child{break-after:auto}
@media screen{body{background:#eee}section,main{background:#fff;margin:0 auto 8mm}main{width:210mm;padding:12mm 10mm}}
.top{display:flex;justify-content:space-between;align-items:center;font-weight:700;color:#6B4A36}.top img{height:10mm${color ? '' : ';filter:grayscale(1)'}}
h1{display:flex;align-items:center;justify-content:center;gap:4mm;font-size:27pt;line-height:1.2;margin:5mm 0 6mm;color:#4A2C1C;text-align:center}mark{color:inherit;background:${color ? '#FFD668' : 'none'};border-radius:7mm;padding:2mm 9mm${color ? '' : ';border:.5mm solid #2B1A10'}}h1 small{font-size:12pt;color:#6B5548}
.cols{flex:1;display:grid;grid-template-columns:1fr 1fr;gap:5mm;min-height:0}ol{list-style:none;display:grid;min-width:0}
li{display:grid;grid-template-columns:8mm 45mm 1fr;align-items:center;padding:0 1.5mm;border-radius:2mm}li:nth-child(odd),tbody tr:nth-child(odd){background:${color ? '#FFF4D3' : '#F1F1F1'}}
.n{font:700 9.5pt Sg;color:${color ? '#8A5600' : '#555'}}.en{white-space:nowrap}.en b{font:700 14.5pt Sg;letter-spacing:-.2pt}.en.l b{font-size:11.5pt}.en i{font-style:normal;font-size:9pt;color:#6B5548}.th{font-size:12pt;line-height:1.2}
table{width:100%;border-collapse:collapse}th{text-align:left;padding:2mm;border-bottom:.5mm solid #4A2C1C}td{padding:2.6mm 2mm;vertical-align:top;width:46%}td.n,th:first-child{width:8%}tr{break-inside:avoid}td small{display:block;font-size:9.5pt;color:#5E3B26;margin-top:1mm}td:nth-child(3) b{background:none}
f-r{display:inline-flex;flex-direction:column;text-align:center;vertical-align:middle;line-height:1.15}f-t{border-bottom:.3mm solid;padding:0 1mm}f-b{padding:0 1mm}
footer{display:flex;justify-content:space-between;font-size:9pt;color:#6B5548;margin-top:4mm}`;
  return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${escapeHtml(t.title)} | BeeReady</title><style>${css}</style></head><body>${body}<script>addEventListener('load',function(){document.fonts.ready.then(function(){print()})})</script></body></html>`;
}
