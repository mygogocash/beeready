import { usePathname } from 'expo-router';
import { Platform } from 'react-native';

import { metaFor } from '@/lib/page-meta';

/**
 * Title, description, canonical and share tags for the current page (web only). React 19 moves
 * <title>, <meta> and <link> rendered here into <head> during the static export and keeps them in
 * step when the learner moves between pages.
 */
export function PageHead() {
  const pathname = usePathname();
  if (Platform.OS !== 'web') return null;
  const { meta, url } = metaFor(pathname);
  return (
    <>
      <title>{meta.title}</title>
      <meta name="description" content={meta.description} />
      <link rel="canonical" href={url} />
      {meta.noindex ? <meta name="robots" content="noindex" /> : null}
      <meta property="og:title" content={meta.title} />
      <meta property="og:description" content={meta.description} />
      <meta property="og:url" content={url} />
      <meta name="twitter:title" content={meta.title} />
      <meta name="twitter:description" content={meta.description} />
      {meta.jsonLd ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c') }} /> : null}
    </>
  );
}
