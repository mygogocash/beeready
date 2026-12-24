/**
 * Splits large ID lists into D1-safe batches (SQLite limits bound parameters per statement,
 * and Payload's `where: { field: { in: ids } }` binds one parameter per ID).
 */
export async function chunkedFindByIds<T>(
  findChunk: (ids: string[]) => Promise<{ docs: T[] }>,
  ids: readonly string[],
  chunkSize = 80,
): Promise<T[]> {
  const unique = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))]
  if (unique.length === 0) return []
  const size = Math.max(1, Math.floor(chunkSize))
  const chunks: string[][] = []
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size))
  }
  const results = await Promise.all(chunks.map((chunk) => findChunk(chunk)))
  return results.flatMap((result) => result.docs)
}
