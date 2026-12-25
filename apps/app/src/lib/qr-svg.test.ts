// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { describe, expect, it } from 'bun:test';

import { buildSafeQrSvgDataUri } from './qr-svg';

describe('buildSafeQrSvgDataUri', () => {
  it('reconstructs allow-listed rect and path primitives into an SVG data URI', () => {
    const raw =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 33 33"><rect x="0" y="0" width="33" height="33" fill="#ffffff"/><path d="M1 1h7v7H1z" fill="#000000" shape-rendering="crispEdges"/></svg>';
    const uri = buildSafeQrSvgDataUri(raw);
    expect(uri).not.toBeNull();
    expect(uri.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    const decoded = decodeURIComponent(uri.slice('data:image/svg+xml;charset=utf-8,'.length));
    expect(decoded).toContain('viewBox="0 0 33 33"');
    expect(decoded).toContain('<rect x="0" y="0" width="33" height="33" fill="#ffffff"/>');
    expect(decoded).toContain('<path d="M1 1h7v7H1z" fill="#000000" shape-rendering="crispEdges"/>');
  });

  it('strips scripts, foreignObject, image tags, and event handler attributes', () => {
    const raw =
      '<svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(1)</script><foreignObject><b>x</b></foreignObject><image href="https://evil.test/x.png"/><rect x="0" y="0" width="10" height="10" fill="url(javascript:alert(1))" onclick="evil()"/></svg>';
    const uri = buildSafeQrSvgDataUri(raw);
    expect(uri).not.toBeNull();
    const decoded = decodeURIComponent(uri.slice('data:image/svg+xml;charset=utf-8,'.length));
    expect(decoded).not.toMatch(/script|foreignObject|image|onload|onclick|javascript|evil/i);
    expect(decoded).toContain('<rect x="0" y="0" width="10" height="10"/>');
  });

  it('returns null when no safe primitives are present', () => {
    expect(buildSafeQrSvgDataUri('<svg><script>alert(1)</script></svg>')).toBeNull();
    expect(buildSafeQrSvgDataUri('')).toBeNull();
  });
});
