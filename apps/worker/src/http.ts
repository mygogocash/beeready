/**
 * Streaming request body readers with strict byte caps. Cancels the underlying stream immediately
 * when the byte limit is exceeded so oversized payloads are never buffered in Worker memory.
 */

export type ReadTextResult = { ok: true; text: string } | { ok: false; tooLarge: boolean };
export type ReadJsonResult<T> = { ok: true; data: T } | { ok: false; tooLarge: boolean };

export async function readTextLimited(req: Request, maxBytes: number): Promise<ReadTextResult> {
  const lenHeader = req.headers.get('content-length');
  if (lenHeader !== null) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await req.body?.cancel().catch(() => {});
      return { ok: false, tooLarge: true };
    }
  }
  if (!req.body) return { ok: true, text: '' };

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
  return { ok: true, text: new TextDecoder().decode(out) };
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
