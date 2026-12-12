import { describe, expect, it } from 'vitest';

import { isIndexingAllowed, robotsDirectives, robotsMetaContent, robotsTxt } from '../src/seo';

const SITE = 'https://www.example.co.th';

describe('search-engine rules (EXPO_PUBLIC_ALLOW_INDEXING)', () => {
  it('turns indexing on only for an explicit "true" or "1"', () => {
    for (const on of ['true', 'TRUE', '1', ' true ']) expect(isIndexingAllowed(on), on).toBe(true);
    for (const off of [undefined, '', 'false', '0', 'yes', 'production', 'on']) expect(isIndexingAllowed(off), String(off)).toBe(false);
  });

  it('production: public pages indexed, app screens noindex but followed', () => {
    expect(robotsMetaContent(robotsDirectives('public', true))).toBe('index, follow, max-image-preview:large');
    expect(robotsMetaContent(robotsDirectives('app', true))).toBe('noindex, follow');
  });

  it('any other build: every page noindex, nofollow', () => {
    expect(robotsMetaContent(robotsDirectives('public', false))).toBe('noindex, nofollow');
    expect(robotsMetaContent(robotsDirectives('app', false))).toBe('noindex, nofollow');
  });

  it('robots.txt: production keeps crawlers out of the API only and lists the sitemap', () => {
    const txt = robotsTxt({ indexingAllowed: true, siteUrl: SITE });
    expect(txt.match(/^(Allow|Disallow): .*$/gm)).toEqual(['Allow: /', 'Disallow: /api/']);
    expect(txt).toContain(`Sitemap: ${SITE}/sitemap.xml\n`);
  });

  it('robots.txt: any other build disallows everything and advertises no sitemap', () => {
    const txt = robotsTxt({ indexingAllowed: false, siteUrl: SITE });
    expect(txt.match(/^(Allow|Disallow): .*$/gm)).toEqual(['Disallow: /']);
    expect(txt).toMatch(/^User-agent: \*$/m);
    expect(txt).not.toContain('Sitemap:');
  });
});
