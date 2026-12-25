/**
 * Streaming request body readers with strict byte caps. Cancels the underlying stream immediately
 * when the byte limit is exceeded so oversized payloads are never buffered in Worker memory.
 */

export type ReadBytesResult = { ok: true; bytes: Uint8Array } | { ok: false; tooLarge: boolean };
export type ReadTextResult = { ok: true; text: string } | { ok: false; tooLarge: boolean };
export type ReadJsonResult<T> = { ok: true; data: T } | { ok: false; tooLarge: boolean };
export type SlipImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic';

const HEIC_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
  'avif',
  'avis',
]);

function ascii4(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!);
}

/** Sniffs image format from magic bytes rather than trusting the declared Content-Type header. */
export function detectSlipImageType(bytes: Uint8Array): SlipImageMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 12 && ascii4(bytes, 0) === 'RIFF' && ascii4(bytes, 8) === 'WEBP') {
    return 'image/webp';
  }
  if (bytes.length >= 12 && ascii4(bytes, 4) === 'ftyp') {
    if (HEIC_BRANDS.has(ascii4(bytes, 8))) return 'image/heic';
    const boxSize =
      ((bytes[0]! << 24) >>> 0) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!;
    const end = Math.min(bytes.length, boxSize >= 16 ? boxSize : bytes.length);
    for (let offset = 16; offset + 4 <= end; offset += 4) {
      if (HEIC_BRANDS.has(ascii4(bytes, offset))) return 'image/heic';
    }
  }
  return null;
}

export async function readBytesLimited(req: Request, maxBytes: number): Promise<ReadBytesResult> {
  const lenHeader = req.headers.get('content-length');
  if (lenHeader !== null) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await req.body?.cancel().catch(() => {});
      return { ok: false, tooLarge: true };
    }
  }
  if (!req.body) return { ok: true, bytes: new Uint8Array(0) };

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, tooLarge: false };
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: out };
}

export async function readTextLimited(req: Request, maxBytes: number): Promise<ReadTextResult> {
  const read = await readBytesLimited(req, maxBytes);
  if (!read.ok) return read;
  return { ok: true, text: new TextDecoder().decode(read.bytes) };
}

export async function readJsonLimited<T = unknown>(
  req: Request,
  maxBytes: number,
  emptyAs?: T,
): Promise<ReadJsonResult<T>> {
  const read = await readTextLimited(req, maxBytes);
  if (!read.ok) return read;
  if (read.text.trim().length === 0) {
    if (emptyAs !== undefined) return { ok: true, data: emptyAs };
    return { ok: false, tooLarge: false };
  }
  try {
    return { ok: true, data: JSON.parse(read.text) as T };
  } catch {
    return { ok: false, tooLarge: false };
  }
}
