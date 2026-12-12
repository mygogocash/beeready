import { type RobotsDirectives, type SeoPageKind, robotsDirectives } from '@beeready/shared';

import { INDEXING_ALLOWED, OG_IMAGE, PUBLIC_PAGES, type PublicPage, SITE_NAME, absoluteUrl } from './site';

/**
 * <head> tags for the static HTML: title, description, robots, canonical URL, Open Graph and Twitter
 * cards. A route exports `generateMetadata` (Expo Router 58 calls it at export time and writes the
 * tags into that page's HTML), e.g.
 *   export const generateMetadata = () => pageMetadata(PUBLIC_PAGES.faq);
 * Routes without one (the app screens, 404) get APP_METADATA from +html.tsx: the same card, but
 * noindex and no canonical URL.
 *
 * Robots: only the production build (EXPO_PUBLIC_ALLOW_INDEXING=true, see site.ts) indexes the public
 * pages and gives them a canonical URL; every other build is noindex, nofollow everywhere
 * (packages/shared/src/seo.ts).
 *
 * Every URL is absolute, from SITE_URL: LINE, Facebook and search engines need absolute og:image
 * and canonical URLs.
 */

/** The subset of Expo Router's Metadata type (expo-server) used here. */
export interface PageMetadata {
  title: string;
  description: string;
  robots: RobotsDirectives;
  alternates?: { canonical: string };
  openGraph: {
    type: 'website';
    siteName: string;
    locale: string;
    title: string;
    description: string;
    url: string;
    images: { url: string; width: number; height: number; alt: string; type: string }[];
  };
  twitter: { card: 'summary_large_image'; title: string; description: string; images: { url: string; alt: string }[] };
}

function build(page: Omit<PublicPage, 'path'> & { path?: string }, kind: SeoPageKind): PageMetadata {
  const url = absoluteUrl(page.path ?? '/');
  const image = absoluteUrl(OG_IMAGE.path);
  return {
    title: page.title,
    description: page.description,
    robots: robotsDirectives(kind, INDEXING_ALLOWED),
    // A canonical URL only where the page may be indexed (noindex with a canonical sends mixed signals).
    ...(kind === 'public' && INDEXING_ALLOWED ? { alternates: { canonical: url } } : {}),
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      locale: 'th_TH',
      title: page.title,
      description: page.description,
      url,
      images: [{ url: image, width: OG_IMAGE.width, height: OG_IMAGE.height, alt: OG_IMAGE.alt, type: 'image/png' }],
    },
    twitter: { card: 'summary_large_image', title: page.title, description: page.description, images: [{ url: image, alt: OG_IMAGE.alt }] },
  };
}

/** A public page: indexed, with its canonical URL, on the production build. */
export function pageMetadata(page: PublicPage): PageMetadata {
  return build(page, 'public');
}

/** App screens: the landing page's card for link previews, but noindex and no canonical URL. */
export const APP_TITLE = 'BeeReady · เตรียมสอบ ก.พ. ภาค ก';
export const APP_METADATA: PageMetadata = build({ title: APP_TITLE, description: PUBLIC_PAGES.home.description }, 'app');

/** document.title for a path after a client-side navigation (the static HTML already has it). */
export function titleFor(pathname: string): string {
  const path = pathname.replace(/\/+$/, '') || '/';
  return Object.values(PUBLIC_PAGES).find((p) => p.path === path)?.title ?? APP_TITLE;
}
