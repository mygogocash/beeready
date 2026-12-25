import { describe, expect, it } from 'bun:test';

import { applyJsonLd } from './sync-landing-jsonld';

describe('applyJsonLd', () => {
  it('inserts before </head> without interpreting $-replacement patterns', () => {
    const html = '<html><head><title>x</title></head><body></body></html>';
    const block = '<!-- jsonld:start --><script type="application/ld+json">{"price":"$& $$ $1"}</script><!-- jsonld:end -->';
    const next = applyJsonLd(html, block);
    expect(next).toBe(`<html><head><title>x</title>${block}\n</head><body></body></html>`);
  });

  it('replaces an existing marker block cleanly', () => {
    const html = '<head><!-- jsonld:start -->old<!-- jsonld:end --></head>';
    const block = '<!-- jsonld:start -->{"v":"$$"}<!-- jsonld:end -->';
    expect(applyJsonLd(html, block)).toBe(`<head>${block}</head>`);
  });

  it('throws when markers are missing and </head> is absent, or when markers are mismatched', () => {
    expect(() => applyJsonLd('<html><body>no head</body></html>', 'x')).toThrow();
    expect(() => applyJsonLd('<head><!-- jsonld:start -->broken</head>', 'x')).toThrow();
    expect(() => applyJsonLd('<head><!-- jsonld:end -->broken</head>', 'x')).toThrow();
  });
});
