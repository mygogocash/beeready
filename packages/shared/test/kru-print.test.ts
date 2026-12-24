import { describe, expect, it } from 'vitest';

import { type PrintAssets, type PrintLesson, PRINT_BEES, escapeHtml, renderPrintHtml, richText, safeAssetUrl } from '../src/kru/print';

const assets: PrintAssets = {
  logo: '/print/logo.svg',
  fonts: { sarabun400: '/s4.ttf', sarabun700: '/s7.ttf', grotesk700: '/g7.ttf' },
  bees: Object.fromEntries(PRINT_BEES.map((b) => [b, `/print/bee-${b}.webp`])) as PrintAssets['bees'],
};

const lesson: PrintLesson = {
  doc: {
    id: 'l1',
    version: 1,
    kicker: 'Grammar',
    title: 'Passive <Voice>',
    subtitle: 'ดู **be + V.3**',
    sections: [
      {
        id: 's1',
        title: 'สูตร',
        blocks: [
          { type: 'formula', text: 'S + **be + V.3**' },
          { type: 'tip', text: 'ทริก: มองหา be' },
          { type: 'trap', text: 'จุดระวัง: อย่าสับสน has กับ have' },
          { type: 'table', header: ['a', 'b'], rows: [['1', '2']] },
        ],
      },
    ],
    quiz: ['q1', 'q2', 'q3', 'q4', 'q5'],
  },
  questions: ['q1', 'q2', 'q3', 'q4', 'q5'].map((id, i) => ({ id, prompt: `ข้อ ${id}`, choices: ['a', 'b', 'c', 'd'], answerIndex: i % 4, explanation: 'เพราะ **x**' })),
};

describe('print pages', () => {
  it('escapes text and turns **bold** into the given tag', () => {
    expect(escapeHtml('<a href="x">&\'')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
    expect(richText('a **b** <c>', 'u')).toBe('a <u>b</u> &lt;c&gt;');
  });

  it('refuses asset urls that could break out of the style sheet or an attribute', () => {
    expect(safeAssetUrl('https://x.dev/print/a.ttf')).toBe('https://x.dev/print/a.ttf');
    expect(safeAssetUrl('/print/a.webp')).toBe('/print/a.webp');
    for (const bad of ['javascript:alert(1)', '/a.ttf")}</style><script>', "/a'b", 'data:text/html,x', '/a b'])
      expect(() => safeAssetUrl(bad)).toThrow();
    expect(() => renderPrintHtml([lesson], { mode: 'bw', userName: '', assets: { ...assets, logo: '"><script>' } })).toThrow();
  });

  it('renders the three groups with the locked strips, the answers and the footer name', () => {
    const html = renderPrintHtml([lesson], { mode: 'color', userName: 'มะลิ <script>', assets });
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html.match(/class="grp"/g)).toHaveLength(3);
    expect(html).toContain('data-end="ลองทำ 5 ข้อ"');
    expect(html).toContain('data-end="ดูเฉลยละเอียด"');
    expect(html).toContain('data-more="เฉลยละเอียดต่อ"');
    expect(html).toContain('Passive &lt;Voice&gt;');
    expect(html).not.toContain('มะลิ <script>');
    expect(html).toContain('ใช้ส่วนตัวสำหรับ มะลิ &lt;script&gt;');
    expect(html).toContain('<u>be + V.3</u>'); // formula chips
    expect(html).not.toContain('ทริก: มองหา'); // the label is not repeated
    expect(html).toContain('class="trap"');
    expect(html).not.toContain('จุดระวัง: อย่าสับสน'); // the label is not repeated
    expect(html).toContain('อย่าสับสน has กับ have');
    expect(html).toContain('ตอบ ค. c'); // q3 answer chip
    expect(html.match(/class="r ok"/g)).toHaveLength(5);
    expect(html.match(/class="r no"/g)).toHaveLength(15);
    expect(html).toContain('/print/bee-ready.webp');
    expect(html).not.toMatch(/watermark|class="wm"/);
  });

  it('uses the honey palette in colour and greys in black and white', () => {
    const color = renderPrintHtml([lesson], { mode: 'color', userName: '', assets });
    const bw = renderPrintHtml([lesson], { mode: 'bw', userName: '', assets });
    expect(color).toContain('--honey:#FFD45E');
    expect(color).toContain('--green:#2E9B47');
    expect(bw).toContain('--honey:#DCDCDC');
    expect(bw).not.toContain('#2E9B47');
    expect(bw).toContain('--red:#111111');
    expect(bw).toContain('--redHi:#EDEDED');
    expect(bw).toContain('class="trap"');
    expect(bw).toContain('grayscale(1)');
    expect(color).toContain('ใช้ส่วนตัวสำหรับ ผู้ใช้ BeeReady');
  });

  it('prints the plain version with bold key words and no marker behind them', () => {
    const marked = renderPrintHtml([lesson], { mode: 'color', userName: '', assets });
    const plain = renderPrintHtml([lesson], { mode: 'color', userName: '', assets, highlight: false });
    expect(renderPrintHtml([lesson], { mode: 'color', userName: '', assets, highlight: true })).toBe(marked);
    expect(marked).not.toContain('.p b{background:none');
    expect(plain).toContain('.p b{background:none');
    // Same pages and the same words: only the style differs.
    const body = (html: string) => html.slice(html.indexOf('<body>'));
    expect(body(plain)).toBe(body(marked));
  });

  it('prints every lesson of a set in order', () => {
    const two = renderPrintHtml([lesson, { ...lesson, doc: { ...lesson.doc, id: 'l2', title: 'บทสอง' } }], { mode: 'bw', userName: 'x', assets });
    expect(two.match(/class="grp"/g)).toHaveLength(6);
    expect(two.indexOf('Passive &lt;Voice&gt;')).toBeLessThan(two.indexOf('บทสอง'));
    expect(two).toContain('บทเรียนทั้งชุด');
  });
});
