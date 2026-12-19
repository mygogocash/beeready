export const PROMPTPAY_CARD_WIDTH = 720;
export const PROMPTPAY_CARD_HEIGHT = 992;

export interface PromptPayCardOptions {
  qrSvg: string;
  amount: number;
  orderId: string;
  /** Optional logo URL drawn inside the header badge (never over the QR matrix). */
  logoUrl?: string;
}

export interface SavePromptPayOptions extends PromptPayCardOptions {
  /** Called with a PNG data URL when falling back to long-press preview mode. */
  onPreview?: (dataUrl: string) => void;
  /** Optional pre-rendered PNG blob to avoid rendering twice. */
  blob?: Blob;
}

export type SavePromptPayResult = 'shared' | 'downloaded' | 'preview';

const XML_ENTITY_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

const VALID_VIEWBOX = /^\s*-?\d+(?:\.\d+)?[\s,]+-?\d+(?:\.\d+)?[\s,]+\d+(?:\.\d+)?[\s,]+\d+(?:\.\d+)?\s*$/;
const SAFE_LENGTH = /^\d+(?:\.\d+)?%?$/;
const SAFE_COLOR = /^(?:#[0-9a-fA-F]{3,8}|white|black|none|transparent)$/;
const SAFE_PATH_D = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/;
const SAFE_SHAPE_RENDERING = /^(?:crispEdges|auto|geometricPrecision)$/;
const IN_APP_DOWNLOAD_BLOCKED_UA = /\bLine\/|FBAN|FBAV|Instagram|MicroMessenger/i;
const LONG_OPAQUE_ID = /^[A-Za-z0-9_-]{20,}$/;

/** Escapes text or attribute values for safe interpolation into XML/SVG markup. */
export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => XML_ENTITY_MAP[ch] ?? ch);
}

/** Formats a THB amount with exact two decimals, e.g. `฿45.00` or `฿245.00`. */
export function formatPromptPayAmount(amount: number): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  return `฿${safe.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Returns a short human-readable order reference suitable for the saved card. */
export function formatOrderRef(orderId: string): string {
  const trimmed = orderId.trim();
  if (!trimmed) return '-';
  if (LONG_OPAQUE_ID.test(trimmed)) return trimmed.slice(-8).toUpperCase();
  return trimmed;
}

/** Returns a safe download filename for a PromptPay QR PNG card. */
export function buildPromptPayFilename(orderId: string): string {
  const safe = formatOrderRef(orderId)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `beeready-promptpay-${safe || 'qr'}.png`;
}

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
 * Extracts a validated viewBox and reconstructs ONLY allow-listed `<rect>` and `<path>`
 * primitives from the QR SVG. Every other tag, attribute, comment, or declaration is discarded.
 */
function extractEmbeddedQr(qrSvg: string): { viewBox: string; inner: string } {
  const match = qrSvg.match(/<svg\b([^>]*)>([\s\S]*)<\/svg>/i);
  if (!match) {
    return { viewBox: '0 0 100 100', inner: reconstructSafePrimitives(qrSvg) };
  }
  const attrs = match[1] ?? '';
  const inner = reconstructSafePrimitives(match[2] ?? '');
  const rawViewBox = readAttr(attrs, 'viewBox');
  if (rawViewBox && VALID_VIEWBOX.test(rawViewBox)) {
    return { viewBox: rawViewBox.trim().replace(/[\s,]+/g, ' '), inner };
  }
  const w = Number.parseFloat(readAttr(attrs, 'width') ?? '');
  const h = Number.parseFloat(readAttr(attrs, 'height') ?? '');
  if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
    return { viewBox: `0 0 ${w} ${h}`, inner };
  }
  return { viewBox: '0 0 100 100', inner };
}

/**
 * Builds a crisp, branded BeeReady PromptPay SVG card suitable for high-DPI PNG export.
 * All dynamic text values are XML-escaped and embedded QR markup is sanitized.
 */
export function buildPromptPayCardSvg(opts: { qrSvg: string; amount: number; orderId: string }): string {
  const { viewBox, inner } = extractEmbeddedQr(opts.qrSvg);
  const amountText = escapeXml(formatPromptPayAmount(opts.amount));
  const orderRefText = escapeXml(formatOrderRef(opts.orderId));
  const font = "Sarabun, 'Noto Sans Thai', 'Thonburi', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PROMPTPAY_CARD_WIDTH}" height="${PROMPTPAY_CARD_HEIGHT}" viewBox="0 0 ${PROMPTPAY_CARD_WIDTH} ${PROMPTPAY_CARD_HEIGHT}">`,
    `<rect x="0" y="0" width="${PROMPTPAY_CARD_WIDTH}" height="${PROMPTPAY_CARD_HEIGHT}" rx="44" fill="#FFF6DC"/>`,
    `<rect x="14" y="14" width="${PROMPTPAY_CARD_WIDTH - 28}" height="${PROMPTPAY_CARD_HEIGHT - 28}" rx="34" fill="#FFF6DC" stroke="#4A2C1C" stroke-width="6"/>`,
    // Brand header badge + wordmark
    `<g transform="translate(216, 48)">`,
    `<rect x="0" y="0" width="60" height="60" rx="18" fill="#FFC93C" stroke="#4A2C1C" stroke-width="4"/>`,
    `<polygon points="30,13 44,21 44,39 30,47 16,39 16,21" fill="#4A2C1C"/>`,
    `<polygon points="30,21 37,25 37,35 30,39 23,35 23,25" fill="#FFC93C"/>`,
    `<text x="78" y="42" fill="#4A2C1C" font-family="${font}" font-size="40" font-weight="700" letter-spacing="-0.5">BeeReady</text>`,
    `</g>`,
    // PromptPay pill
    `<rect x="260" y="132" width="200" height="50" rx="12" fill="#113566"/>`,
    `<text x="360" y="166" text-anchor="middle" fill="#FFFFFF" font-family="${font}" font-size="26" font-weight="700">PromptPay</text>`,
    // High-contrast white QR container with generous quiet zone
    `<rect x="100" y="206" width="520" height="520" rx="28" fill="#FFFFFF" stroke="#4A2C1C" stroke-width="4"/>`,
    `<svg x="140" y="246" width="440" height="440" viewBox="${escapeXml(viewBox)}" preserveAspectRatio="xMidYMid meet">${inner}</svg>`,
    // Amount + order reference + bank scan instruction
    `<text x="360" y="772" text-anchor="middle" fill="#6B5B50" font-family="${font}" font-size="22" font-weight="400">ยอดที่ต้องชำระ</text>`,
    `<text x="360" y="832" text-anchor="middle" fill="#2B1A10" font-family="${font}" font-size="56" font-weight="700">${amountText}</text>`,
    `<line x1="160" y1="858" x2="560" y2="858" stroke="#DCC5B6" stroke-width="2" stroke-dasharray="8 8"/>`,
    `<text x="360" y="892" text-anchor="middle" fill="#5E3B26" font-family="${font}" font-size="22" font-weight="700">Ref: ${orderRefText}</text>`,
    `<text x="360" y="924" text-anchor="middle" fill="#8A5A3B" font-family="${font}" font-size="18" font-weight="700">สแกนและชำระภายใน 15 นาที</text>`,
    `<text x="360" y="952" text-anchor="middle" fill="#8A7767" font-family="${font}" font-size="18" font-weight="400">เปิดแอปธนาคาร &gt; สแกนจากรูป</text>`,
    `</svg>`,
  ].join('');
}

function loadImage(src: string, crossOrigin?: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image-load-failed'));
    img.src = src;
  });
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** Converts a Blob to a base64 data URL (used for long-press `<img>` preview in WebViews). */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('data-url-failed'));
    };
    reader.onerror = () => reject(new Error('data-url-failed'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Renders the branded PromptPay SVG card to a high-DPI PNG Blob on an offscreen `<canvas>`.
 * Optional `logoUrl` overlays cleanly inside the header badge so the QR stays 100% scannable.
 */
export async function renderPromptPayPngBlob(opts: PromptPayCardOptions): Promise<Blob> {
  const svg = buildPromptPayCardSvg(opts);
  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const img = await loadImage(svgUrl);
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = PROMPTPAY_CARD_WIDTH * scale;
    canvas.height = PROMPTPAY_CARD_HEIGHT * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas-2d-unavailable');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    if (opts.logoUrl) {
      try {
        const logo = await loadImage(opts.logoUrl, 'anonymous');
        ctx.save();
        drawRoundedRect(ctx, 216 * scale, 48 * scale, 60 * scale, 60 * scale, 18 * scale);
        ctx.clip();
        ctx.drawImage(logo, 216 * scale, 48 * scale, 60 * scale, 60 * scale);
        ctx.restore();
      } catch {
        // Keep the built-in vector mark if the optional logo cannot be loaded.
      }
    }

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('png-encode-failed'))), 'image/png');
    });
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

function isDownloadBlockedInApp(): boolean {
  if (typeof navigator === 'undefined') return true;
  return IN_APP_DOWNLOAD_BLOCKED_UA.test(navigator.userAgent ?? '');
}

/**
 * Saves the branded PromptPay QR PNG card on the user's device:
 * 1. Tries the Web Share API with the PNG file when supported.
 * 2. Falls back to `<a download>` when not blocked by in-app WebView restrictions.
 * 3. Returns `'preview'` (and calls `onPreview` with a data URL) so LINE/LIFF users can long-press to save.
 * Cancelling the native share sheet (`AbortError`) cleanly falls back to `'preview'` without error.
 */
export async function savePromptPayQr(opts: SavePromptPayOptions): Promise<SavePromptPayResult> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return 'preview';

  const blob = opts.blob ?? (await renderPromptPayPngBlob(opts));
  const filename = buildPromptPayFilename(opts.orderId);
  const title = 'PromptPay QR - BeeReady';

  const notifyPreview = async (): Promise<'preview'> => {
    if (opts.onPreview) {
      opts.onPreview(await blobToDataUrl(blob));
    }
    return 'preview';
  };

  if (typeof navigator !== 'undefined' && typeof File !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, { type: 'image/png' });
      const canShareFiles = typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
      if (canShareFiles) {
        try {
          await navigator.share({ files: [file], title });
          return 'shared';
        } catch (err) {
          const name = err instanceof Error ? err.name : (err as { name?: string } | null)?.name;
          if (name === 'AbortError') {
            return await notifyPreview();
          }
          // Fall through to download / preview on unsupported share failures.
        }
      }
    } catch {
      // Fall through to download / preview when File or canShare throws.
    }
  }

  const canAnchorDownload =
    !isDownloadBlockedInApp() &&
    typeof HTMLAnchorElement !== 'undefined' &&
    'download' in HTMLAnchorElement.prototype &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function';

  if (canAnchorDownload) {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      return 'downloaded';
    } catch {
      URL.revokeObjectURL(objectUrl);
    }
  }

  return await notifyPreview();
}
