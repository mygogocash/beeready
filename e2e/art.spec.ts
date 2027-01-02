import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

/**
 * Broken-picture guard (L, 2026-12-23: "do not let any spots over again"). Nine page illustrations
 * were flat pictures around one badly cut-out bee: cut off at the bottom, patchy, blurry. These
 * checks look at the art itself, so such a picture fails CI:
 * - every illustration file is a drawing (SVG) with a WebP twin for the phone app, never a raster alone;
 * - no drawing (lesson diagrams too) hides a picture inside, or is cut off by its own frame;
 * - every WebP twin looks like its drawing (not patchy, cropped or out of date);
 * - every picture on the public pages loads, is not stretched, and is not blown up past its size.
 */
const APP = path.join(__dirname, '../apps/app');
const DIRS = ['assets/kru', 'assets/kru/stickers', 'assets/kru/scene', 'public/landing-img', 'public/landing-img/s', 'public/brand'];
/** L's receipt picture: no drawing exists. Shown at 128 px at most from a 256 px file. */
const RASTER_ONLY = new Set(['assets/kru/slip.webp']);
/** Patterns that run to the edge on purpose (they are tiled or hang from an edge). */
const FULL_BLEED = new Set(['prop-honey-drip.svg', 'prop-honeycomb-pattern.svg']);

const files = DIRS.flatMap((d) => readdirSync(path.join(APP, d)).filter((f) => /\.(svg|webp|png|jpe?g)$/.test(f)).map((f) => `${d}/${f}`));
const svgs = files.filter((f) => f.endsWith('.svg'));
/** Every lesson diagram (wide and phone drawing) as [name, svg]. */
const LESSONS = path.join(__dirname, '../content/kru/lessons');
const diagrams = readdirSync(LESSONS).flatMap((f) => {
  const found: [string, string][] = [];
  JSON.parse(readFileSync(path.join(LESSONS, f), 'utf8'), (key, value: unknown) => {
    if (typeof value === 'string' && value.startsWith('<svg')) found.push([`${f} diagram ${found.length + 1} (${key})`, value]);
    return value;
  });
  return found;
});
const data = (f: string) => `data:image/${f.endsWith('.svg') ? 'svg+xml' : 'webp'};base64,${readFileSync(path.join(APP, f)).toString('base64')}`;

test.describe('art files', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone-360', 'same files on every screen'));

  test('every illustration is a drawing with a phone-app twin', () => {
    const rasterOnly = files.filter((f) => !f.endsWith('.svg') && !RASTER_ONLY.has(f) && !existsSync(path.join(APP, f.replace(/\.\w+$/, '.svg'))));
    expect(rasterOnly, 'flat pictures: build a scene from the kit drawings instead (components/bee/scene.tsx)').toEqual([]);
    const noTwin = svgs.filter((f) => f.startsWith('assets/kru/') && !existsSync(path.join(APP, f.replace('.svg', '.webp'))));
    expect(noTwin, 'drawings with no WebP twin (iPhone and Android cannot show SVG)').toEqual([]);
    const hidden = svgs.filter((f) => /<image\b|data:image/.test(readFileSync(path.join(APP, f), 'utf8')));
    expect(hidden, 'drawings with a flat picture inside').toEqual([]);
  });

  test('no drawing is cut off by its frame', async ({ page }) => {
    const cut: string[] = [];
    const drawings = [...svgs.filter((f) => !FULL_BLEED.has(path.basename(f))).map((f) => [f, readFileSync(path.join(APP, f), 'utf8')] as const), ...diagrams];
    expect(diagrams.length).toBeGreaterThan(50);
    const CHUNK = 12;
    for (let idx = 0; idx < drawings.length; idx += CHUNK) {
      const batch = drawings.slice(idx, idx + CHUNK);
      // Draw each with 10% more room on every side: ink in that margin is ink the real frame cuts off.
      const results = await page.evaluate(async (items) => {
        return Promise.all(
          items.map(async ([f, svg]) => {
            const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
            // Words are left out: their width depends on the web font, which is not loaded here.
            root.querySelectorAll('text').forEach((t) => t.remove());
            const [x, y, w, h] = root.getAttribute('viewBox')!.split(/[\s,]+/).map(Number) as [number, number, number, number];
            const m = Math.max(w, h) * 0.1;
            root.setAttribute('viewBox', `${x - m} ${y - m} ${w + 2 * m} ${h + 2 * m}`);
            const k = 400 / Math.max(w + 2 * m, h + 2 * m);
            const W = Math.round((w + 2 * m) * k);
            const H = Math.round((h + 2 * m) * k);
            root.setAttribute('width', `${W}`);
            root.setAttribute('height', `${H}`);
            const img = new Image();
            img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
            await img.decode();
            const c = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d')!;
            c.drawImage(img, 0, 0, W, H);
            const px = c.getImageData(0, 0, W, H).data;
            const edge = m * k - 1.5;
            let n = 0;
            for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if ((i < edge || j < edge || i > W - edge || j > H - edge) && px[(j * W + i) * 4 + 3]! > 60) n++;
            return [f, n] as const;
          }),
        );
      }, batch);
      for (const [f, outside] of results) {
        if (outside > 3) cut.push(`${f} (${outside} px outside)`);
      }
    }
    expect(cut).toEqual([]);
  });

  test('every phone-app picture matches its drawing', async ({ page }) => {
    const wrong: string[] = [];
    const kruSvgs = svgs.filter((s) => s.startsWith('assets/kru/'));
    const CHUNK = 12;
    for (let idx = 0; idx < kruSvgs.length; idx += CHUNK) {
      const batch = kruSvgs.slice(idx, idx + CHUNK).map((f) => [f, data(f), data(f.replace('.svg', '.webp'))] as const);
      const results = await page.evaluate(async (items) => {
        const S = 160;
        return Promise.all(
          items.map(async ([f, svgSrc, webpSrc]) => {
            const [a, b] = await Promise.all(
              [svgSrc, webpSrc].map(async (src) => {
                const img = new Image();
                img.src = src;
                await img.decode();
                const c = Object.assign(document.createElement('canvas'), { width: S, height: S }).getContext('2d')!;
                c.fillStyle = '#9fc';
                c.fillRect(0, 0, S, S);
                c.imageSmoothingQuality = 'high';
                c.drawImage(img, 0, 0, S, S);
                return c.getImageData(0, 0, S, S).data;
              }),
            );
            let n = 0;
            for (let i = 0; i < a!.length; i += 4) if (Math.abs(a![i]! - b![i]!) + Math.abs(a![i + 1]! - b![i + 1]!) + Math.abs(a![i + 2]! - b![i + 2]!) > 150) n++;
            return [f, (n / (S * S)) * 100] as const;
          }),
        );
      }, batch);
      for (const [f, diff] of results) {
        if (diff > 1.5) wrong.push(`${f}: ${diff.toFixed(1)}% differs`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

for (const url of ['/', '/login', '/register', '/free', '/about', '/faq', '/contact', '/no-such-page']) {
  test(`pictures are whole and sharp on ${url}`, async ({ page }) => {
    await page.goto(url);
    await page.waitForLoadState('load');
    await page.evaluate(() => {
      for (const img of [...document.images]) {
        if (img.loading === 'lazy') img.loading = 'eager';
      }
    });
    await expect(async () => {
      const bad = await page.evaluate(async () => {
        const out: string[] = [];
        for (const img of [...document.images]) {
          // react-native-web keeps the <img> invisible and paints its parent: measure the parent.
          const box = img.style.opacity === '0' || getComputedStyle(img).opacity === '0' ? img.parentElement! : img;
          const w = box.offsetWidth;
          const h = box.offsetHeight;
          if (!w || !h) continue;
          const name = (img.currentSrc || img.src).split('/').pop();
          if (!img.complete || !img.naturalWidth) {
            out.push(`${name} did not load`);
            continue;
          }
          // How large the picture is drawn: "contain" fits it whole; a plain <img> fills its box.
          const contain = box !== img;
          const scale = contain ? Math.min(w / img.naturalWidth, h / img.naturalHeight) : w / img.naturalWidth;
          // (An SVG keeps its own shape in any box.)
          if (!contain && !/\.svg/.test(img.currentSrc) && getComputedStyle(img).objectFit === 'fill' && Math.abs(w / h / (img.naturalWidth / img.naturalHeight) - 1) > 0.03) out.push(`${name} is stretched`);
          if (!/\.svg/.test(img.currentSrc) && !img.currentSrc.startsWith('data:image/svg') && scale > 1.02) out.push(`${name} is blown up x${scale.toFixed(2)}`);
        }
        return out;
      });
      expect(bad).toEqual([]);
    }).toPass({ timeout: 10_000 });
  });
}
