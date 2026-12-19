// Home-screen, browser and store icons from the real BeeReady logo files (tools/brand/*.svg).
//
//   node tools/make-icons.mjs        # from the repo root; rewrites the PNGs listed below
//
// Writes apps/app/public/icons/*.png and apps/app/assets/images/*.png. The PNGs are committed;
// the build does not run this. The logo is never redrawn here: only the brand files are placed.
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = path.join(root, 'apps/app/public/icons');
const imgDir = path.join(root, 'apps/app/assets/images');
mkdirSync(iconsDir, { recursive: true });

const HONEY_100 = '#FFEFC4';
const CREAM = '#FBF7EF';
const COLOR = readFileSync(path.join(root, 'tools/brand/BeeReady-Square-Color.svg'), 'utf8');
const BLACK = readFileSync(path.join(root, 'tools/brand/BeeReady-Square-Black.svg'), 'utf8');
// The bee alone (no wordmark), for sizes too small to read the name.
const BEE_ONLY = '100 40 840 700';

/** The square logo file scaled to `share` of the side, centred, on `background` (rounded by `radius`). */
function icon({ svg = COLOR, share = 0.84, background = null, radius = 0, viewBox = null }) {
	let s = svg.replace(/ width="\d+" height="\d+"/, ' width="100%" height="100%"');
	if (viewBox) s = s.replace(/viewBox="[^"]+"/, `viewBox="${viewBox}"`);
	const pad = ((1 - share) / 2) * 100;
	return `<div style="width:100%;height:100%;box-sizing:border-box;padding:${pad}%;${background ? `background:${background};` : ''}border-radius:${radius * 100}%">${s}</div>`;
}

const ICONS = [
	{ file: path.join(iconsDir, 'icon-192.png'), size: 192, html: icon({ background: HONEY_100, radius: 0.22, share: 0.86 }) },
	{ file: path.join(iconsDir, 'icon-512.png'), size: 512, html: icon({ background: HONEY_100, radius: 0.22, share: 0.86 }) },
	// "maskable": full-bleed background, the logo inside the central safe circle.
	{ file: path.join(iconsDir, 'maskable-192.png'), size: 192, html: icon({ background: HONEY_100, share: 0.66 }) },
	{ file: path.join(iconsDir, 'maskable-512.png'), size: 512, html: icon({ background: HONEY_100, share: 0.66 }) },
	// iOS rounds the corners itself and shows transparency as black: a full square.
	{ file: path.join(iconsDir, 'apple-touch-icon.png'), size: 180, html: icon({ background: HONEY_100, share: 0.84 }) },
	// Browser tab: the bee alone on a transparent background.
	{ file: path.join(imgDir, 'favicon.png'), size: 48, html: icon({ share: 1, viewBox: BEE_ONLY }) },
	{ file: path.join(imgDir, 'icon.png'), size: 1024, html: icon({ background: HONEY_100, share: 0.86 }) },
	{ file: path.join(imgDir, 'splash-icon.png'), size: 456, html: icon({ share: 1 }) },
	{ file: path.join(imgDir, 'android-icon-foreground.png'), size: 512, html: icon({ share: 0.62 }) },
	{ file: path.join(imgDir, 'android-icon-background.png'), size: 512, html: `<div style="width:100%;height:100%;background:${CREAM}"></div>` },
	{ file: path.join(imgDir, 'android-icon-monochrome.png'), size: 432, html: icon({ svg: BLACK, share: 0.62 }) },
];

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const i of ICONS) {
	await page.setViewportSize({ width: i.size, height: i.size });
	await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent"><div style="width:${i.size}px;height:${i.size}px">${i.html}</div></body></html>`);
	await page.screenshot({ path: i.file, omitBackground: true, clip: { x: 0, y: 0, width: i.size, height: i.size } });
	console.log(`${path.relative(root, i.file)} (${i.size}x${i.size})`);
}
await browser.close();
