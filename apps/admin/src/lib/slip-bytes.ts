import { fileTypeFromBuffer } from 'file-type'

export type BoundedImageResult =
  | { ok: true; bytes: ArrayBuffer; contentType: string }
  | { ok: false; reason: 'too_large' | 'invalid_type' }

const HEIF_MIMES = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'])

export const isHeicMime = (mime: string): boolean => HEIF_MIMES.has(mime)

/**
 * Reads a proxied slip response body up to `maxBytes` (never calling unbounded `arrayBuffer()`),
 * cancels the stream immediately if it exceeds the cap, and verifies the actual magic bytes with
 * `file-type`. Returns the detected MIME type rather than trusting upstream Content-Type.
 */
export async function readBoundedSlipImage(
  res: Response,
  maxBytes: number,
  allowedMimes: ReadonlySet<string>,
): Promise<BoundedImageResult> {
  const headerLength = res.headers.get('content-length')
  if (headerLength !== null) {
    const declared = Number(headerLength)
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {})
      return { ok: false, reason: 'too_large' }
    }
  }

  let bytes: Uint8Array
  if (!res.body) {
    bytes = new Uint8Array(0)
  } else {
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.byteLength === 0) continue
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          return { ok: false, reason: 'too_large' }
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
  }

  const detected = await fileTypeFromBuffer(bytes)
  if (!detected) return { ok: false, reason: 'invalid_type' }
  const mime = detected.mime.toLowerCase()
  const allowed =
    allowedMimes.has(mime) ||
    (isHeicMime(mime) && (allowedMimes.has('image/heic') || allowedMimes.has('image/heif')))
  if (!allowed) return { ok: false, reason: 'invalid_type' }

  const buffer =
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? (bytes.buffer as ArrayBuffer)
      : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  return {
    ok: true,
    bytes: buffer,
    contentType: mime,
  }
}
