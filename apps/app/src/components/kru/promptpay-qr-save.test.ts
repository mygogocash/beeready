import { describe, expect, it } from 'vitest';

import {
  PROMPTPAY_CARD_HEIGHT,
  PROMPTPAY_CARD_WIDTH,
  buildPromptPayCardSvg,
  buildPromptPayFilename,
  escapeXml,
  formatOrderRef,
  formatPromptPayAmount,
} from './promptpay-qr-save';

const SAMPLE_QR =
  '<svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 198 198" preserveAspectRatio="xMinYMin meet"><rect width="100%" height="100%" fill="white" cx="0" cy="0"/><path d="M0,0l6,0 0,6 -6,0 0,-6z" stroke="transparent" fill="black"/></svg>';

describe('buildPromptPayCardSvg', () => {
  it('names the receiver of a Stripe QR instead of the 15-minute line', () => {
    const base = { qrSvg: SAMPLE_QR, amount: 45, orderId: 'pi_1' };
    const svg = buildPromptPayCardSvg({ ...base, receiver: 'A & B LTD' });
    expect(svg).toContain('ผู้รับ A &amp; B LTD');
    expect(svg).not.toContain('15 นาที');
    expect(buildPromptPayCardSvg(base)).toContain('15 นาที');
  });

  it('returns a valid branded SVG card containing the embedded QR and exact THB amount', () => {
    const svg = buildPromptPayCardSvg({
      qrSvg: SAMPLE_QR,
      amount: 45,
      orderId: 'pp_12345',
    });

    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain(`width="${PROMPTPAY_CARD_WIDTH}"`);
    expect(svg).toContain(`height="${PROMPTPAY_CARD_HEIGHT}"`);
    expect(svg).toContain('BeeReady');
    expect(svg).toContain('PromptPay');
    expect(svg).toContain('viewBox="0 0 198 198"');
    expect(svg).toContain('M0,0l6,0 0,6 -6,0 0,-6z');
    expect(svg).toContain('฿45.00');
    expect(svg).toContain('Ref: pp_12345');
    expect(svg).toContain('สแกนและชำระภายใน 15 นาที');
    expect(svg).toContain('#FFF6DC');
  });

  it('formats larger THB amounts with two decimals and thousands separators', () => {
    expect(formatPromptPayAmount(45)).toBe('฿45.00');
    expect(formatPromptPayAmount(245)).toBe('฿245.00');
    expect(formatPromptPayAmount(1299.5)).toBe('฿1,299.50');

    const svg = buildPromptPayCardSvg({
      qrSvg: SAMPLE_QR,
      amount: 245,
      orderId: 'ord_245',
    });
    expect(svg).toContain('฿245.00');
  });

  it('shortens long opaque order IDs to an uppercase tail reference', () => {
    const ref = formatOrderRef('01948a7b-9c2d-7000-8000-abcdef123456');
    expect(ref).toBe('EF123456');
    expect(buildPromptPayFilename('01948a7b-9c2d-7000-8000-abcdef123456')).toBe('beeready-promptpay-ef123456.png');

    const svg = buildPromptPayCardSvg({
      qrSvg: SAMPLE_QR,
      amount: 245,
      orderId: '01948a7b9c2d70008000abcdef123456',
    });
    expect(svg).toContain('Ref: EF123456');
  });

  it('XML-escapes interpolated orderId values safely', () => {
    const evil = 'ord_<script>&"\'';
    expect(escapeXml(evil)).toBe('ord_&lt;script&gt;&amp;&quot;&apos;');

    const svg = buildPromptPayCardSvg({
      qrSvg: SAMPLE_QR,
      amount: 45,
      orderId: evil,
    });
    expect(svg).toContain('Ref: ord_&lt;script&gt;&amp;&quot;&apos;');
    expect(svg).not.toContain('<script>');
  });

  it('reconstructs only allow-listed rect/path primitives and discards unsafe markup from qrSvg', () => {
    const dirtyQr =
      '<?xml version="1.0"?><!-- evil comment --><svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(2)</script><rect width="10" height="10" onclick="alert(3)" fill="#000" href="javascript:alert(4)"/><path d="M0,0l6,0 0,6 -6,0 0,-6z" stroke="transparent" fill="black" shape-rendering="crispEdges" onmouseover="alert(5)"/><path d="M0,0;alert(6)" fill="black"/><rect width="10" height="10" fill="url(javascript:alert(7))"/><foreignObject><div>bad</div></foreignObject></svg>';
    const svg = buildPromptPayCardSvg({
      qrSvg: dirtyQr,
      amount: 45,
      orderId: 'safe-1',
    });
    expect(svg).not.toContain('<?xml');
    expect(svg).not.toContain('<!--');
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('foreignObject');
    expect(svg).not.toContain('onload=');
    expect(svg).not.toContain('onclick=');
    expect(svg).not.toContain('onmouseover=');
    expect(svg).not.toContain('javascript:');
    expect(svg).toContain('<rect width="10" height="10" fill="#000"/>');
    expect(svg).toContain('<path d="M0,0l6,0 0,6 -6,0 0,-6z" fill="black" stroke="transparent" shape-rendering="crispEdges"/>');
    expect(svg).not.toContain('M0,0;alert(6)');
    expect(svg).not.toContain('url(');
  });

  it('falls back to numeric width/height when qrSvg has no valid viewBox', () => {
    const noViewBox = '<svg width="120" height="120" viewBox="bad"><rect width="120" height="120" fill="#000"/></svg>';
    const svg = buildPromptPayCardSvg({
      qrSvg: noViewBox,
      amount: 45,
      orderId: 'ord_novb',
    });
    expect(svg).toContain('viewBox="0 0 120 120"');
  });
});
