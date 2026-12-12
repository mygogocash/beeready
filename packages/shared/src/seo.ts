/**
 * Search-engine rules for the web build, shared by the app's <head> tags (apps/app/src/lib/metadata.ts,
 * +html.tsx) and the robots.txt that scripts/build-seo.ts writes, so the two always agree.
 *
 * Only the production site may be indexed. A build is production when it is built with
 * EXPO_PUBLIC_ALLOW_INDEXING=true (and EXPO_PUBLIC_SITE_URL set to the production URL; build-seo.ts
 * refuses the flag without it). Every other build (dev, staging, local, CI) is closed to search
 * engines: robots.txt disallows everything and every page carries noindex, nofollow.
 * On the production site the public pages are indexed and the app screens stay noindex.
 */

/** The build flag's value (EXPO_PUBLIC_ALLOW_INDEXING): "true" or "1" turns indexing on. */
export function isIndexingAllowed(flag: string | undefined): boolean {
  return /^(true|1)$/i.test((flag ?? '').trim());
}

/** Public pages (landing, FAQ, contact, …) or app screens (home, lessons, exams, …). */
export type SeoPageKind = 'public' | 'app';

export interface RobotsDirectives {
  index: boolean;
  follow: boolean;
  'max-image-preview'?: 'large';
}

/** The robots directives for a page of this kind. */
export function robotsDirectives(kind: SeoPageKind, indexingAllowed: boolean): RobotsDirectives {
  if (!indexingAllowed) return { index: false, follow: false };
  return kind === 'public' ? { index: true, follow: true, 'max-image-preview': 'large' } : { index: false, follow: true };
}

/** The content of <meta name="robots">, written the way Expo Router writes generateMetadata's robots. */
export function robotsMetaContent(d: RobotsDirectives): string {
  const parts = [d.index ? 'index' : 'noindex', d.follow ? 'follow' : 'nofollow'];
  if (d['max-image-preview']) parts.push(`max-image-preview:${d['max-image-preview']}`);
  return parts.join(', ');
}

/**
 * robots.txt. Production: everything but the API, plus the sitemap. The app screens stay
 * crawlable on purpose, so search engines can read their noindex tag (a URL blocked here can
 * still be listed from links). Any other build: nothing.
 */
export function robotsTxt(opts: { indexingAllowed: boolean; siteUrl: string }): string {
  if (!opts.indexingAllowed) {
    return [`# ${opts.siteUrl}: not the production site, closed to search engines.`, 'User-agent: *', 'Disallow: /', ''].join('\n');
  }
  return [
    `# ${opts.siteUrl}: the app screens carry noindex; the sitemap lists the public pages.`,
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    '',
    `Sitemap: ${opts.siteUrl}/sitemap.xml`,
    '',
  ].join('\n');
}
