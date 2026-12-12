// Generates the Open Graph / Twitter card image: apps/app/public/og.png, 1200x630.
// The mascot is the app's own SVG (mascot.web.tsx, rendered to markup here), the text is set in the
// app's Noto Sans Thai, and the colours are the Tailwind theme's. Headless Chrome takes the shot.
//
//   bun tools/og-image.tsx            (or: cd apps/app && bun run og-image)
//
// Uses the installed Google Chrome through Playwright (as the e2e tests do). Re-run it when the
// headline or the mascot changes, and commit the PNG.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { chromium } from '@playwright/test';
import { renderToStaticMarkup } from 'react-dom/server';

import { Bee } from '../apps/app/src/components/mascot.web';

const root = path.join(import.meta.dir, '..');
const out = path.join(root, 'apps/app/public/og.png');
const font = (file: string) => `data:font/ttf;base64,${readFileSync(path.join(root, 'apps/app/assets/fonts', file)).toString('base64')}`;
const bee = renderToStaticMarkup(<Bee mood="cheer" size={300} />);

const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"><style>
@font-face{font-family:NotoSansThai;font-weight:400;src:url(${font('NotoSansThai_400Regular.ttf')})}
@font-face{font-family:NotoSansThai;font-weight:700;src:url(${font('NotoSansThai_700Bold.ttf')})}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;font-family:NotoSansThai;background:#FBF7EF;color:#0C1633}
.card{position:absolute;inset:0;display:flex;align-items:center;padding:0 72px;gap:40px}
.text{flex:1;display:flex;flex-direction:column;gap:22px}
.brand{display:flex;align-items:center;gap:12px;font-weight:700;font-size:34px;color:#14224A}
.dot{width:16px;height:16px;border-radius:50%;background:#F5B400}
h1{font-size:60px;line-height:1.35;font-weight:700;color:#0C1633;white-space:nowrap}
h1 span{background:#FFE08C;border-radius:14px;padding:0 12px}
p{font-size:31px;line-height:1.55;color:#3C4460}
.chips{display:flex;gap:12px;flex-wrap:wrap}
.chip{font-size:24px;font-weight:700;padding:6px 20px;border-radius:999px;background:#14224A;color:#fff}
.chip.honey{background:#F5B400;color:#0C1633}
.art{width:380px;height:380px;flex-shrink:0;border-radius:48px;background:#fff;border:3px solid #E6E8EF;display:flex;align-items:center;justify-content:center}
.band{position:absolute;left:0;right:0;bottom:0;height:14px;background:#F5B400}
</style></head><body><div class="card">
<div class="text">
  <div class="brand"><div class="dot"></div>BeeReady</div>
  <h1>เตรียมสอบ ก.พ. ภาค ก<br><span>ฟรี</span> ทีละนิดกับบี</h1>
  <p>ฝึกแล้วรู้ผลทันทีพร้อมคำอธิบาย<br>ข้อสอบเสมือนจริงแบบจับเวลาเหมือน e-Exam</p>
  <div class="chips"><div class="chip honey">ไม่ต้องสมัครสมาชิก</div><div class="chip">3 วิชา ระดับปริญญาตรี</div></div>
</div>
<div class="art">${bee}</div>
</div><div class="band"></div></body></html>`;

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.setContent(html, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: out, type: 'png' });
await browser.close();
console.log(`og-image: ${path.relative(root, out)} (${Math.round(statSync(out).size / 1000)} KB)`);
