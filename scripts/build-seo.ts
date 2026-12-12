/**
 * Writes robots.txt and sitemap.xml into the Expo web export (apps/app/dist), from the same site URL,
 * page list and indexing flag the app uses for its <head> tags (apps/app/src/lib/site.ts,
 * EXPO_PUBLIC_SITE_URL and EXPO_PUBLIC_ALLOW_INDEXING). Runs at the end of `export:web`.
 *
 * - robots.txt (packages/shared/src/seo.ts): on the production build (EXPO_PUBLIC_ALLOW_INDEXING=true)
 *   it keeps crawlers out of the API only, so they can read the app screens' noindex tag; on every
 *   other build (dev, staging, local, CI) it disallows everything.
 * - The sitemap lists the public pages only, and only those the export produced (so /privacy and
 *   /terms join it by themselves once their pages exist).
 * - EXPO_PUBLIC_ALLOW_INDEXING without EXPO_PUBLIC_SITE_URL is an error: the canonical URLs would
 *   point at the dev site.
 *
 *   bun scripts/build-seo.ts [dist=apps/app/dist]
 */
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { robotsTxt } from '@beeready/shared';

import { INDEXING_ALLOWED, PUBLIC_PAGES, SITE_URL, SITE_URL_CONFIGURED, absoluteUrl } from '../apps/app/src/lib/site';

const dist = path.resolve(process.argv[2] ?? path.join(import.meta.dir, '../apps/app/dist'));
if (!existsSync(path.join(dist, 'index.html'))) {
  console.error(`build-seo: no export in ${dist} (run expo export first)`);
  process.exit(1);
}
if (INDEXING_ALLOWED && !SITE_URL_CONFIGURED) {
  console.error('build-seo: EXPO_PUBLIC_ALLOW_INDEXING=true needs EXPO_PUBLIC_SITE_URL (the production URL)');
  process.exit(1);
}

const htmlFile = (p: string) => path.join(dist, p === '/' ? 'index.html' : `${p.slice(1)}.html`);
const pages = Object.values(PUBLIC_PAGES).filter((p) => existsSync(htmlFile(p.path)));
const missing = Object.values(PUBLIC_PAGES).filter((p) => !pages.includes(p));

const robots = robotsTxt({ indexingAllowed: INDEXING_ALLOWED, siteUrl: SITE_URL });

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
  `build-seo: ${SITE_URL}, ${INDEXING_ALLOWED ? 'production: indexable' : 'not production: robots.txt disallows all, pages noindex'}, sitemap ${pages.map((p) => p.path).join(' ')}` +
    (missing.length ? ` (not built yet: ${missing.map((p) => p.path).join(' ')})` : ''),
);
