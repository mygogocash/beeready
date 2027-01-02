import { describe, expect, it } from 'vitest'

import { chunkedFindByIds } from '../src/lib/query-chunks'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('chunkedFindByIds', () => {
  it('returns an empty array without calling findChunk when there are no valid ids', async () => {
    let calls = 0
    const docs = await chunkedFindByIds(
      async (ids) => {
        calls += 1
        return { docs: ids }
      },
      ['', '', null as unknown as string, undefined as unknown as string],
    )
    expect(docs).toEqual([])
    expect(calls).toBe(0)
  })

  it('deduplicates ids in first-seen order and drops empty strings', async () => {
    const seenChunks: string[][] = []
    const docs = await chunkedFindByIds(
      async (ids) => {
        seenChunks.push(ids)
        return { docs: ids.map((id) => ({ id })) }
      },
      ['a', '', 'b', 'a', 'c', 'b', 'd', 'e'],
      2,
    )
    expect(seenChunks).toEqual([['a', 'b'], ['c', 'd'], ['e']])
    expect(docs).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }])
  })

  it('preserves chunk ordering even when earlier chunks resolve later', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `id-${i}`)
    const docs = await chunkedFindByIds(
      async (chunk) => {
        const idx = Number(chunk[0].split('-')[1])
        await sleep(Math.max(0, 25 - idx * 2))
        return { docs: chunk.map((id) => `doc:${id}`) }
      },
      ids,
      2,
    )
    expect(docs).toEqual(ids.map((id) => `doc:${id}`))
  })

  it('caps in-flight chunks at 5 by default', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `id-${i}`)
    let inFlight = 0
    let maxInFlight = 0
    let totalChunks = 0

    const docs = await chunkedFindByIds(
      async (chunk) => {
        totalChunks += 1
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        await sleep(10)
        inFlight -= 1
        return { docs: chunk }
      },
      ids,
      2,
    )

    expect(totalChunks).toBe(20)
    expect(maxInFlight).toBe(5)
    expect(docs).toEqual(ids)
  })

  it('respects custom maxConcurrency and clamps invalid values safely', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `id-${i}`)
    let inFlight = 0
    let maxInFlight = 0

    await chunkedFindByIds(
      async (chunk) => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        await sleep(8)
        inFlight -= 1
        return { docs: chunk }
      },
      ids,
      1,
      2,
    )
    expect(maxInFlight).toBe(2)

    let serialMax = 0
    let serialInFlight = 0
    await chunkedFindByIds(
      async (chunk) => {
        serialInFlight += 1
        serialMax = Math.max(serialMax, serialInFlight)
        await sleep(2)
        serialInFlight -= 1
        return { docs: chunk }
      },
      ['x', 'y', 'z'],
      1,
      0,
    )
    expect(serialMax).toBe(1)

    let nanMax = 0
    let nanInFlight = 0
    const nanDocs = await chunkedFindByIds(
      async (chunk) => {
        nanInFlight += 1
        nanMax = Math.max(nanMax, nanInFlight)
        await sleep(5)
        nanInFlight -= 1
        return { docs: chunk }
      },
      ids,
      1,
      Number.NaN,
    )
    expect(nanMax).toBe(5)
    expect(nanDocs).toEqual(ids)
  })

  it('stops scheduling new chunks after a rejection', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `id-${i}`)
    let started = 0

    await expect(
      chunkedFindByIds(
        async (chunk) => {
          started += 1
          if (chunk[0] === 'id-0') {
            throw new Error('boom')
          }
          await sleep(15)
          return { docs: chunk }
        },
        ids,
        1,
        2,
      ),
    ).rejects.toThrow('boom')

    expect(started).toBeLessThanOrEqual(2)
  })
})
