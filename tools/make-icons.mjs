// Home-screen and browser icons from the BeeReady mascot (the "happy" bee of
// apps/app/src/components/mascot.web.tsx), rendered with the installed Chrome.
//
//   node tools/make-icons.mjs        # from the repo root; rewrites the PNGs listed below
//
// Writes apps/app/public/icons/{icon-192,icon-512,maskable-192,maskable-512,apple-touch-icon}.png
// and apps/app/assets/images/favicon.png (Expo turns it into /favicon.ico). The PNGs are committed;
// the build does not run this.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = path.join(root, 'apps/app/public/icons');
mkdirSync(iconsDir, { recursive: true });

const NAVY = '#14224A';
const HONEY_100 = '#FFEFC4';

// The mascot, happy mood (viewBox 0 0 120 120). Its drawing spans about x 6-114, y 10-101.
const BEE = `
<defs><clipPath id="body"><ellipse cx="60" cy="70" rx="35" ry="31"/></clipPath></defs>
<g fill="#E3EEFF" stroke="${NAVY}" stroke-width="3" stroke-linejoin="round">
  <path d="M44 46 C26 20 6 30 14 46 C20 58 36 56 44 50 Z"/><path d="M76 46 C94 20 114 30 106 46 C100 58 84 56 76 50 Z"/>
</g>
<g fill="none" stroke="${NAVY}" stroke-width="3" stroke-linecap="round"><path d="M50 42 C46 30 38 26 34 18"/><path d="M70 42 C74 30 82 26 86 18"/></g>
<circle cx="33" cy="16" r="5.5" fill="#F5B400" stroke="${NAVY}" stroke-width="3"/>
<circle cx="87" cy="16" r="5.5" fill="#F5B400" stroke="${NAVY}" stroke-width="3"/>
<ellipse cx="60" cy="70" rx="35" ry="31" fill="#F5B400"/>
<g clip-path="url(#body)" fill="${NAVY}"><rect x="20" y="84" width="80" height="7" rx="3"/><rect x="20" y="96" width="80" height="7" rx="3"/></g>
<ellipse cx="60" cy="70" rx="35" ry="31" fill="none" stroke="${NAVY}" stroke-width="3"/>
<ellipse cx="41" cy="72" rx="5" ry="3" fill="#FF8F6B" opacity="0.55"/><ellipse cx="79" cy="72" rx="5" ry="3" fill="#FF8F6B" opacity="0.55"/>
<circle cx="49" cy="61" r="6" fill="${NAVY}"/><circle cx="71" cy="61" r="6" fill="${NAVY}"/>
<circle cx="51" cy="59" r="2" fill="#fff"/><circle cx="73" cy="59" r="2" fill="#fff"/>
<path d="M51 72 Q60 81 69 72" fill="none" stroke="${NAVY}" stroke-width="3" stroke-linecap="round"/>`;

/**
 * One icon as SVG: `background` fills the square (rounded by `radius`, a share of the side), and the
 * bee's drawing is scaled to `beeWidth` (a share of the side) and centred.
 */
function iconSvg({ background, radius = 0, beeWidth }) {
	const side = 120;
	const scale = (beeWidth * side) / 108; // the drawing is 108 units wide
	const cx = 60;
	const cy = 55.5; // middle of y 10-101
	const tx = side / 2 - cx * scale;
	const ty = side / 2 - cy * scale;
	const bg = background
		? `<rect width="${side}" height="${side}" rx="${radius * side}" fill="${background}"/>`
		: '';
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}">${bg}<g transform="translate(${tx} ${ty}) scale(${scale})">${BEE}</g></svg>`;
}

const ICONS = [
	// "any": a rounded honey tile with the bee filling most of it.
	{ file: path.join(iconsDir, 'icon-192.png'), size: 192, svg: iconSvg({ background: HONEY_100, radius: 0.22, beeWidth: 0.78 }) },
	{ file: path.join(iconsDir, 'icon-512.png'), size: 512, svg: iconSvg({ background: HONEY_100, radius: 0.22, beeWidth: 0.78 }) },
	// "maskable": full-bleed background, the bee inside the central safe circle (80% of the side).
	{ file: path.join(iconsDir, 'maskable-192.png'), size: 192, svg: iconSvg({ background: HONEY_100, beeWidth: 0.6 }) },
	{ file: path.join(iconsDir, 'maskable-512.png'), size: 512, svg: iconSvg({ background: HONEY_100, beeWidth: 0.6 }) },
	// iOS rounds the corners itself and shows transparency as black: a full square.
	{ file: path.join(iconsDir, 'apple-touch-icon.png'), size: 180, svg: iconSvg({ background: HONEY_100, beeWidth: 0.74 }) },
	// Browser tab: the bee alone on a transparent background.
	{ file: path.join(root, 'apps/app/assets/images/favicon.png'), size: 48, svg: iconSvg({ beeWidth: 1 }) },
];

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER === 'chromium' ? undefined : 'chrome' });
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const icon of ICONS) {
	await page.setViewportSize({ width: icon.size, height: icon.size });
	await page.setContent(
		`<!doctype html><html><body style="margin:0;background:transparent">` +
			icon.svg.replace('<svg ', `<svg width="${icon.size}" height="${icon.size}" style="display:block" `) +
			`</body></html>`,
	);
	await page.screenshot({ path: icon.file, omitBackground: true, clip: { x: 0, y: 0, width: icon.size, height: icon.size } });
	console.log(`${path.relative(root, icon.file)} (${icon.size}x${icon.size})`);
}
await browser.close();
