/**
 * Writes robots.txt and sitemap.xml into the Expo web export (apps/app/dist). Runs at the end of
 * `export:web`.
 *
 * The indexing mode and the site origin are read back from the exported index.html (its robots
 * tag and og:url), not from this process's environment: Expo may have taken EXPO_PUBLIC_SITE_URL and
 * EXPO_PUBLIC_ALLOW_INDEXING from an .env file this process never sees, and robots.txt must match
 * the pages whatever the source.
 *
 * - robots.txt (packages/shared/src/seo.ts): on the production build it keeps crawlers out of the
 *   API only, so they can read the app screens' noindex tag; on every other build (dev, staging,
 *   local, CI) it disallows everything.
 * - The sitemap lists the public pages only, and only those the export produced (so /privacy and
 *   /terms join it by themselves once their pages exist).
 * - An indexable build that points at the dev URL (EXPO_PUBLIC_ALLOW_INDEXING without
 *   EXPO_PUBLIC_SITE_URL) is an error.
 *
 *   bun scripts/build-seo.ts [dist=apps/app/dist]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { robotsTxt, seoFromHtml } from '@beeready/shared';

import { DEFAULT_SITE_URL, PUBLIC_PAGES } from '../apps/app/src/lib/site';

const dist = path.resolve(process.argv[2] ?? path.join(import.meta.dir, '../apps/app/dist'));
const indexHtml = path.join(dist, 'index.html');
if (!existsSync(indexHtml)) {
  console.error(`build-seo: no export in ${dist} (run expo export first)`);
  process.exit(1);
}
const seo = seoFromHtml(readFileSync(indexHtml, 'utf8'));
if (!seo) {
  console.error('build-seo: index.html has no robots or og:url meta tag');
  process.exit(1);
}
const { indexingAllowed, origin } = seo;
if (indexingAllowed && origin === DEFAULT_SITE_URL) {
  console.error('build-seo: EXPO_PUBLIC_ALLOW_INDEXING=true needs EXPO_PUBLIC_SITE_URL (the production URL), not the dev URL');
  process.exit(1);
}

const htmlFile = (p: string) => path.join(dist, p === '/' ? 'index.html' : `${p.slice(1)}.html`);
const pages = Object.values(PUBLIC_PAGES).filter((p) => existsSync(htmlFile(p.path)));
const missing = Object.values(PUBLIC_PAGES).filter((p) => !pages.includes(p));

const robots = robotsTxt({ indexingAllowed, siteUrl: origin });

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...pages.map((p) => `  <url><loc>${escapeXml(origin + p.path)}</loc></url>`),
  '</urlset>',
  '',
].join('\n');

writeFileSync(path.join(dist, 'robots.txt'), robots);
writeFileSync(path.join(dist, 'sitemap.xml'), sitemap);
console.log(
  `build-seo: ${origin}, ${indexingAllowed ? 'production: indexable' : 'not production: robots.txt disallows all, pages noindex'}, sitemap ${pages.map((p) => p.path).join(' ')}` +
    (missing.length ? ` (not built yet: ${missing.map((p) => p.path).join(' ')})` : ''),
);
