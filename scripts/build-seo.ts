/**
 * Writes robots.txt and sitemap.xml into the Expo web export (apps/app/dist), from the same site URL
 * and page list the app uses for canonical URLs (apps/app/src/lib/site.ts, EXPO_PUBLIC_SITE_URL).
 * Runs at the end of `export:web`.
 *
 * - The sitemap lists the public pages only, and only those the export produced (so /privacy and
 *   /terms join it by themselves once their pages exist).
 * - robots.txt keeps crawlers out of the API only. The app screens stay crawlable on purpose: they
 *   carry a noindex meta tag, and a crawler has to fetch a page to see it (a URL blocked in
 *   robots.txt can still be listed from links). They are simply not in the sitemap.
 *
 *   bun scripts/build-seo.ts [dist=apps/app/dist]
 */
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { PUBLIC_PAGES, SITE_URL, absoluteUrl } from '../apps/app/src/lib/site';

const dist = path.resolve(process.argv[2] ?? path.join(import.meta.dir, '../apps/app/dist'));
if (!existsSync(path.join(dist, 'index.html'))) {
  console.error(`build-seo: no export in ${dist} (run expo export first)`);
  process.exit(1);
}

const htmlFile = (p: string) => path.join(dist, p === '/' ? 'index.html' : `${p.slice(1)}.html`);
const pages = Object.values(PUBLIC_PAGES).filter((p) => existsSync(htmlFile(p.path)));
const missing = Object.values(PUBLIC_PAGES).filter((p) => !pages.includes(p));

const robots = [
  `# ${SITE_URL}: the app screens carry noindex; the sitemap lists the public pages.`,
  'User-agent: *',
  'Allow: /',
  'Disallow: /api/',
  '',
  `Sitemap: ${absoluteUrl('/sitemap.xml')}`,
  '',
].join('\n');

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...pages.map((p) => `  <url><loc>${escapeXml(absoluteUrl(p.path))}</loc></url>`),
  '</urlset>',
  '',
].join('\n');

writeFileSync(path.join(dist, 'robots.txt'), robots);
writeFileSync(path.join(dist, 'sitemap.xml'), sitemap);
console.log(
  `build-seo: ${SITE_URL}, sitemap ${pages.map((p) => p.path).join(' ')}` +
    (missing.length ? ` (not built yet: ${missing.map((p) => p.path).join(' ')})` : ''),
);
