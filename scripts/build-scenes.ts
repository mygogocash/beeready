/**
 * Draws the page illustrations (log-in, ภาค banners and cards, About, FAQ, Contact, lesson banner) from the kit's
 * original stickers. Every scene is one connected picture: the bee works at a honey desk inside a
 * cream shape, and everything else stands on that desk.
 *
 *   bun run scenes   # writes assets/kru/scene/*.svg + .webp and components/bee/scene-pieces.ts
 *
 * Rules (L, 2026-12-23, after two broken rounds):
 * - one line thickness in the whole picture: `kit` redraws a prop's outline for the size it is shown at;
 * - nothing floats or is cut off: props stand on the desk, the desk hides the bee's lower half;
 * - cream, never yellow, behind the yellow bee.
 *
 * Each piece is its own file, so the log-in page can move the pieces separately. Web shows the SVG,
 * the phone app the WebP twin. Set PW_CHROMIUM to use a browser other than Playwright's own.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

const APP = join(dirname(fileURLToPath(import.meta.url)), '../apps/app');
const KIT = join(APP, 'assets/kru/stickers');
const OUT = join(APP, 'assets/kru/scene');

/** The box every scene is drawn in: x, y, width, height. */
const BOX = [-20, 0, 1040, 780] as const;
const INK = '#4A2C1C';
/** Outline thickness, in box units. */
const LINE = 12;
/** Height of the desk's back edge: things stand here. */
const DESK = 560;
const OVAL = 'M500 62C762 62 942 208 942 408C942 602 752 722 500 722C246 722 58 600 58 404C58 206 240 62 500 62Z';

const HIP_HAND = /<path d="M243 485L229 471"[^>]*>/;
/** Stray marks in the kit drawings that read as faults at this size. */
const TIDY: Record<string, RegExp[]> = {
  'bee-write-notebook': [/(?<=scale\(-1 1\)">)<path d="M272 401C235[^>]*>/, /<path d="M265 449Q248[^>]*>/, /<path d="M596 478Q596[^>]*>/],
  'bee-present-star': [HIP_HAND, /<path d="M749 373L737 379"[^>]*>/, /<g transform="translate\(762 204\)[^]*?<\/g>/, /<g transform="translate\(926 258\)[^]*?<\/g>/],
  'bee-thinking': [HIP_HAND, /<path d="M397 410L383 418"[^>]*>/],
  'bee-thumbs-up': [HIP_HAND],
  'bee-lightbulb': [/<path d="M288 391Q250[^>]*>/, /<path d="M288 391Q250[^>]*>/],
  'prop-honey-jar-open': [/<path d="M48 132Q99[^>]*>/],
};

type Motion = 'grow' | 'float' | 'rise' | 'stand' | 'hop' | 'twinkle';
type Layer = { file: string; body: string; motion: Motion; delay?: number; loop?: number; origin?: [number, number] };

/** A kit drawing at x, y with its size; `redraw` sets its outline to the shared thickness. */
function kit(name: string, x: number, y: number, size: number, { redraw = true, flip = false, tilt = 0 } = {}): string {
  let s = readFileSync(join(KIT, `${name}.svg`), 'utf8').replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  for (const stray of TIDY[name] ?? []) {
    if (!stray.test(s)) throw new Error(`${name}: ${stray} is no longer in the drawing`);
    s = s.replace(stray, '');
  }
  const k = size / 1024;
  const f = LINE / (28 * k);
  // Fine inner lines (under 6) grow less than the outline, so small details stay open.
  if (redraw) s = s.replace(/stroke="#4A2C1C" stroke-width="([\d.]+)"/g, (_, w: string) => `stroke="${INK}" stroke-width="${(+w * (+w < 6 ? 1 + (f - 1) * 0.6 : f)).toFixed(2)}"`);
  const turn = tilt ? `rotate(${tilt} ${size / 2} ${size / 2}) ` : '';
  return `<g transform="translate(${x} ${y}) ${turn}${flip ? `translate(${size} 0) scale(-1 1) ` : ''}scale(${+k.toFixed(5)})">${s}</g>`;
}

const oval: Layer = {
  file: 'oval',
  motion: 'grow',
  delay: 100,
  origin: [500, 400],
  body: `<path d="${OVAL}" transform="translate(0 16)" fill="${INK}" stroke="${INK}" stroke-width="${LINE}"/><path d="${OVAL}" fill="#FFF1D0" stroke="${INK}" stroke-width="${LINE}"/>`,
};
const desk: Layer = {
  ...oval,
  file: 'desk',
  body: `<clipPath id="c"><path d="${OVAL}"/></clipPath><g clip-path="url(#c)"><path d="M0 ${DESK}H1000V800H0Z" fill="#FFC93C"/><path d="M0 ${DESK}H1000V${DESK + 48}H0Z" fill="#FFE07A"/><path d="M0 ${DESK}H1000M0 ${DESK + 48}H1000" stroke="${INK}" stroke-width="${LINE}"/></g><path d="${OVAL}" clip-path="url(#d)" fill="none" stroke="${INK}" stroke-width="${LINE}"/><clipPath id="d"><path d="M0 ${DESK - 6}H1000V800H0Z"/></clipPath>`,
};
const star = (n: number, x: number, y: number, size: number, delay: number): Layer => ({
  file: `star-${n}`,
  motion: 'twinkle',
  delay,
  loop: 3000,
  body: `<path transform="translate(${x} ${y}) scale(${size / 24}) translate(-12 -12)" d="M12 0C13 8 16 11 24 12C16 13 13 16 12 24C11 16 8 13 0 12C8 11 11 8 12 0Z" fill="#FFC93C"/>`,
});
const behind = (name: string, x: number, y: number, size: number, opts = {}): Layer => ({ file: 'bee', motion: 'rise', delay: 500, loop: 3800, origin: [x + size / 2, DESK], body: kit(name, x, y, size, { redraw: false, ...opts }) });
/** A prop standing on the desk: `x` is its middle, `foot` how far down its drawing the base is (0 to 1). */
const stand = (file: string, name: string, x: number, size: number, foot: number, delay: number, opts = {}): Layer => ({ file, motion: 'stand', delay, origin: [x, DESK], body: kit(name, x - size / 2, DESK + 4 - size * foot, size, opts) });
const bubble = (name: string, x: number, y: number, w: number, delay: number): Layer => {
  const s = readFileSync(join(APP, `scripts/art/${name}.svg`), 'utf8');
  const [, vw, vh] = /viewBox="0 0 (\d+) (\d+)"/.exec(s)!;
  const k = w / +vw!;
  const inner = s.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace('stroke-width="7"', `stroke-width="${(LINE / k).toFixed(2)}"`);
  return { file: 'bubble', motion: 'float', delay, loop: 4200, origin: [x + w * 0.3, y + +vh! * k], body: `<g transform="translate(${x} ${y}) scale(${+k.toFixed(4)})">${inner}</g>` };
};

/**
 * The ภาค ก, ข and ค pictures. L wants these kept as they were (2026-12-23: "i didn't tell you to change graphic
 * here"): the drawings of 2026-12-13 in scripts/art/part-*.svg (520 x 380) plus the logo bee, from its clean drawing
 * instead of the old cut-out picture. `k`, x and y place the drawing in the box; the bee is given by its middle and width.
 */
const part = (name: string, k: number, x: number, y: number, bee: { x: number; y: number; w: number; tilt?: number; flip?: boolean }, blob?: string): Layer[] => {
  const inner = (file: string) => readFileSync(join(APP, file), 'utf8').replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const at = `translate(${x} ${y}) scale(${k})`;
  const drawing = inner(`scripts/art/${name}.svg`);
  const size = +(bee.w / 892).toFixed(5);
  const rays = '<path d="M850 215L890 150M925 265L1000 205M960 330L1035 312" stroke="#FFC93C" stroke-width="26" stroke-linecap="round" fill="none"/>';
  return [
    { file: 'drawing', motion: 'grow', delay: 100, body: `<g transform="${at}">${blob ? drawing.replace('fill="#D9ECFC"', `fill="${blob}"`) : drawing}</g>` },
    // bee.svg: viewBox 66 140 892 744, so its middle is 512 512.
    { file: 'bee', motion: 'float', delay: 500, loop: 3800, body: `<g transform="${at} translate(${bee.x} ${bee.y}) rotate(${bee.tilt ?? 0}) scale(${bee.flip ? -size : size} ${size}) translate(-512 -512)">${inner('assets/kru/bee.svg')}${blob ? '' : rays}</g>` },
  ];
};

const SCENES: Record<string, Layer[]> = {
  login: [
    oval,
    star(1, 330, 150, 40, 1200),
    star(2, 735, 165, 50, 900),
    star(3, 850, 300, 30, 1500),
    { ...behind('bee-write-notebook', 222, DESK - 501, 604), origin: [515, DESK] },
    desk,
    { file: 'books', motion: 'stand', delay: 750, origin: [205, DESK], body: kit('prop-book-stack', 98, DESK - 203, 212) },
    { file: 'apple', motion: 'hop', delay: 1150, loop: 4400, origin: [184, DESK - 185], body: kit('prop-apple', 112, DESK - 317, 144) },
    { file: 'jar', motion: 'stand', delay: 870, origin: [800, DESK], body: kit('prop-honey-jar-open', 688, DESK - 222, 232) },
  ],
  'part-a': part('part-a', 2, -36, 4, { x: 250, y: 104, w: 186 }),
  'banner-a': part('part-a', 2, -36, 4, { x: 250, y: 104, w: 186 }, '#FFC93C'),
  'part-b': part('part-b', 1.82, -14, 66, { x: 432, y: 46, w: 157, tilt: 10 }),
  'part-c': part('part-c', 1.94, 18, 20, { x: 82, y: 246, w: 157, tilt: -8, flip: true }),
  about: [
    oval,
    star(1, 300, 165, 40, 1200),
    behind('bee-thumbs-up', 205, 85, 600),
    desk,
    stand('jar', 'prop-honey-jar-closed', 205, 220, 0.93, 750),
    stand('books', 'prop-book-stack', 800, 212, 0.957, 870),
  ],
  faq: [
    oval,
    star(1, 255, 150, 40, 1200),
    behind('bee-thinking', 105, 95, 590),
    bubble('bubble-question', 535, 105, 290, 900),
    desk,
    stand('books', 'prop-book-stack', 760, 212, 0.957, 750),
    stand('jar', 'prop-honey-jar-open', 185, 190, 0.955, 870),
  ],
  contact: [
    oval,
    star(1, 290, 175, 40, 1200),
    behind('bee-contact-envelope', 185, 90, 610),
    desk,
    stand('calendar', 'prop-calendar-circled', 205, 200, 0.93, 750),
    stand('jar', 'prop-honey-jar-open', 825, 190, 0.955, 870),
  ],
  lesson: [
    oval,
    star(1, 290, 175, 40, 1200),
    behind('bee-lightbulb', 200, 95, 610),
    desk,
    stand('books', 'prop-book-stack', 205, 212, 0.957, 750),
    stand('jar', 'prop-honey-jar-open', 800, 210, 0.955, 870),
  ],
};

const scenePiecesPath = join(APP, 'src/components/bee/scene-pieces.ts');
const stageDir = mkdtempSync(join(dirname(OUT), '.scene-stage-'));
const stagedPiecesPath = `${scenePiecesPath}.${process.pid}.tmp`;
const backupDir = `${OUT}.bak-${process.pid}`;
let committed = false;

try {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM });
  try {
    const page = await browser.newPage();
    /** The drawing cut to its own ink (with a little room), and its WebP twin at one pixel per unit. */
    const crop = (body: string) =>
      page.evaluate(
        async ([body, x0, y0, w0, h0]) => {
          const draw = async (x: number, y: number, w: number, h: number) => {
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">${body}</svg>`;
            const img = new Image();
            img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
            await img.decode();
            const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
            const c = canvas.getContext('2d')!;
            c.drawImage(img, 0, 0);
            return { svg, canvas, px: c.getImageData(0, 0, w, h).data };
          };
          const { px } = await draw(x0, y0, w0, h0);
          let [l, t, r, b]: [number, number, number, number] = [w0, h0, 0, 0];
          for (let j = 0; j < h0; j++)
            for (let i = 0; i < w0; i++)
              if (px[(j * w0 + i) * 4 + 3]) {
                l = Math.min(l, i);
                r = Math.max(r, i);
                t = Math.min(t, j);
                b = Math.max(b, j);
              }
          if (l < 1 || t < 1 || r > w0 - 2 || b > h0 - 2) throw new Error(`a piece runs out of the scene box (${[l, t, r, b]})`);
          const at = { x: x0 + l - 2, y: y0 + t - 2, w: r - l + 5, h: b - t + 5 };
          const out = await draw(at.x, at.y, at.w, at.h);
          return { ...at, svg: out.svg, webp: out.canvas.toDataURL('image/webp', 0.92).split(',')[1]! };
        },
        [body, ...BOX] as const,
      );

    const pct = (n: number) => +n.toFixed(2);
    const shared = new Set(['oval', 'desk']);
    const boxes = new Map<string, Awaited<ReturnType<typeof crop>>>();
    let ts = `/** Generated by scripts/build-scenes.ts (\`bun run scenes\`): do not edit. x, y, w are % of the scene's box. */
import { pick } from './pick';

export const SCENE_RATIO = ${BOX[2]} / ${BOX[3]};
export const SCENES = {
`;
    for (const [scene, layers] of Object.entries(SCENES)) {
      ts += `  ${/-/.test(scene) ? `'${scene}'` : scene}: [\n`;
      for (const { file, body, motion, delay = 0, loop = 0, origin } of layers) {
        const name = shared.has(file) ? file : `${scene}-${file}`;
        let box = boxes.get(name);
        if (!box) {
          box = await crop(body);
          boxes.set(name, box);
          writeFileSync(join(stageDir, `${name}.svg`), `${box.svg}\n`);
          writeFileSync(join(stageDir, `${name}.webp`), Buffer.from(box.webp, 'base64'));
        }
        const [ox, oy] = origin ? [((origin[0] - box.x) / box.w) * 100, ((origin[1] - box.y) / box.h) * 100] : [50, 50];
        const path = `../../../assets/kru/scene/${name}`;
        ts += `    { src: pick(require('${path}.svg'), require('${path}.webp')), ratio: ${box.w} / ${box.h}, x: ${pct(((box.x - BOX[0]) / BOX[2]) * 100)}, y: ${pct(((box.y - BOX[1]) / BOX[3]) * 100)}, w: ${pct((box.w / BOX[2]) * 100)}, motion: '${motion}', delay: ${delay}, loop: ${loop}, origin: '${pct(ox)}% ${pct(oy)}%' },\n`;
      }
      ts += '  ],\n';
    }
    mkdirSync(dirname(scenePiecesPath), { recursive: true });
    writeFileSync(stagedPiecesPath, `${ts}} as const;\n`);
    console.log(`${boxes.size} pieces, ${Object.keys(SCENES).length} scenes`);
  } finally {
    await browser.close();
  }

  rmSync(backupDir, { recursive: true, force: true });
  const hadOut = existsSync(OUT);
  if (hadOut) renameSync(OUT, backupDir);
  try {
    renameSync(stageDir, OUT);
    renameSync(stagedPiecesPath, scenePiecesPath);
    committed = true;
  } catch (err) {
    if (existsSync(OUT) && !committed) rmSync(OUT, { recursive: true, force: true });
    if (hadOut && existsSync(backupDir) && !existsSync(OUT)) renameSync(backupDir, OUT);
    throw err;
  } finally {
    if (existsSync(backupDir)) rmSync(backupDir, { recursive: true, force: true });
  }
} finally {
  if (!committed && existsSync(stageDir)) rmSync(stageDir, { recursive: true, force: true });
  if (existsSync(stagedPiecesPath)) rmSync(stagedPiecesPath, { force: true });
}
