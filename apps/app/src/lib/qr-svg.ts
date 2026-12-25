const VALID_VIEWBOX = /^\s*-?\d+(?:\.\d+)?[\s,]+-?\d+(?:\.\d+)?[\s,]+\d+(?:\.\d+)?[\s,]+\d+(?:\.\d+)?\s*$/;
const SAFE_LENGTH = /^\d+(?:\.\d+)?%?$/;
const SAFE_COLOR = /^(?:#[0-9a-fA-F]{3,8}|white|black|none|transparent)$/;
const SAFE_PATH_D = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/;
const SAFE_SHAPE_RENDERING = /^(?:crispEdges|auto|geometricPrecision)$/;

function readAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s/>]+))`, 'i');
  const m = attrs.match(re);
  if (!m) return null;
  return m[1] ?? m[2] ?? m[3] ?? null;
}

function reconstructSafePrimitives(body: string): string {
  const out: string[] = [];
  const tagRe = /<(rect|path)\b([^>]*?)(?:\/>|>(?:\s*<\/\1>)?)/gi;
  for (const match of body.matchAll(tagRe)) {
    const tag = (match[1] ?? '').toLowerCase();
    const rawAttrs = match[2] ?? '';
    if (tag === 'rect') {
      const attrs: string[] = [];
      for (const name of ['x', 'y', 'width', 'height'] as const) {
        const val = readAttr(rawAttrs, name)?.trim();
        if (val && SAFE_LENGTH.test(val)) attrs.push(`${name}="${val}"`);
      }
      const fill = readAttr(rawAttrs, 'fill')?.trim();
      if (fill && SAFE_COLOR.test(fill)) attrs.push(`fill="${fill}"`);
      if (attrs.some((a) => a.startsWith('width=')) && attrs.some((a) => a.startsWith('height='))) {
        out.push(`<rect ${attrs.join(' ')}/>`);
      }
    } else if (tag === 'path') {
      const d = readAttr(rawAttrs, 'd')?.trim();
      if (!d || !SAFE_PATH_D.test(d)) continue;
      const attrs: string[] = [`d="${d}"`];
      const fill = readAttr(rawAttrs, 'fill')?.trim();
      if (fill && SAFE_COLOR.test(fill)) attrs.push(`fill="${fill}"`);
      const stroke = readAttr(rawAttrs, 'stroke')?.trim();
      if (stroke && SAFE_COLOR.test(stroke)) attrs.push(`stroke="${stroke}"`);
      const shapeRendering = readAttr(rawAttrs, 'shape-rendering')?.trim();
      if (shapeRendering && SAFE_SHAPE_RENDERING.test(shapeRendering)) {
        attrs.push(`shape-rendering="${shapeRendering}"`);
      }
      out.push(`<path ${attrs.join(' ')}/>`);
    }
  }
  return out.join('');
}

/**
 * Reconstructs ONLY allow-listed `<rect>` and `<path>` primitives from a PromptPay QR SVG and
 * encodes it as a standalone `data:image/svg+xml` URI for safe rendering inside `<img>` without
 * `dangerouslySetInnerHTML`.
 */
export function buildSafeQrSvgDataUri(qrSvg: string): string | null {
  const match = qrSvg.match(/<svg\b([^>]*)>([\s\S]*)<\/svg>/i);
  const attrs = match?.[1] ?? '';
  const body = match?.[2] ?? qrSvg;
  const inner = reconstructSafePrimitives(body);
  if (!inner) return null;
  const rawViewBox = readAttr(attrs, 'viewBox');
  let viewBox = '0 0 100 100';
  if (rawViewBox && VALID_VIEWBOX.test(rawViewBox)) {
    viewBox = rawViewBox.trim().replace(/[\s,]+/g, ' ');
  } else {
    const w = Number.parseFloat(readAttr(attrs, 'width') ?? '');
    const h = Number.parseFloat(readAttr(attrs, 'height') ?? '');
    if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
      viewBox = `0 0 ${w} ${h}`;
    }
  }
  const safeSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" preserveAspectRatio="xMidYMid meet">${inner}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safeSvg)}`;
}
