/**
 * Splits large ID lists into D1-safe batches (SQLite limits bound parameters per statement,
 * and Payload's `where: { field: { in: ids } }` binds one parameter per ID).
 */
export async function chunkedFindByIds<T>(
  findChunk: (ids: string[]) => Promise<{ docs: T[] }>,
  ids: readonly string[],
  chunkSize = 80,
  maxConcurrency = 5,
): Promise<T[]> {
  const unique = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))]
  if (unique.length === 0) return []
  const size = Math.max(1, Math.floor(chunkSize))
  const chunks: string[][] = []
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size))
  }
  const normalizedConcurrency = Number.isFinite(maxConcurrency)
    ? Math.max(1, Math.floor(maxConcurrency))
    : maxConcurrency === Infinity
      ? chunks.length
      : 5
  const concurrency = Math.min(chunks.length, normalizedConcurrency)
  const results: { docs: T[] }[] = new Array(chunks.length)
  let nextIndex = 0
  let failed = false
  const workers = Array.from({ length: concurrency }, async () => {
    while (!failed && nextIndex < chunks.length) {
      const index = nextIndex++
      try {
        results[index] = await findChunk(chunks[index])
      } catch (error) {
        failed = true
        throw error
      }
    }
  })
  await Promise.all(workers)
  return results.flatMap((result) => result.docs)
}
