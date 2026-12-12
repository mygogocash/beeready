import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CURRENT_CATALOG_KEY, answerFieldPaths, keyedPackKey, publicPackKey, toPublicPack } from '@beeready/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getPlatformProxy } from 'wrangler'

import { type ContentBucket, PublishConflict, packDigest, readLive } from '../src/lib/content-publish'
import { type CmsQuestion, toCmsFields } from '../src/lib/packs'
import { INITIAL_RELEASE_SHA256, SOURCE_PACKS } from '../src/lib/source-packs'

const actual = await vi.importActual<typeof import('../src/lib/content-publish')>('../src/lib/content-publish')

/** The synthetic fixture stands in for the original release, whose digests are INITIAL_RELEASE_SHA256. */
const fixtureRelease = Object.fromEntries(await Promise.all(Object.entries(SOURCE_PACKS).map(async ([p, pack]) => [p, await packDigest(pack)] as const)))
const publishContent = (bucket: ContentBucket, readQuestions: () => Promise<CmsQuestion[]>) => actual.publishContent(bucket, readQuestions, fixtureRelease)
const pointer = async (bucket: ContentBucket) => (await bucket.get(CURRENT_CATALOG_KEY))?.json<{ version: number; released: number[] }>()

const path = '/packs/ocsc-a/analytic.v2.json'
const mockPath = '/packs/ocsc-a/mock-1.v2.json'
const docs = (): CmsQuestion[] => Object.values(SOURCE_PACKS).flatMap((pack) => pack.questions.map((q) => ({
  ...toCmsFields(q),
  exam: { examId: pack.examId },
  subject: { subjectId: q.subjectId },
  topic: { topicId: q.topicId },
  mock: pack.kind === 'mock' ? pack.id : null,
})))

let directory: string
let proxy: Awaited<ReturnType<typeof getPlatformProxy<Record<string, R2Bucket>>>>
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'beeready-admin-export-'))
  const configPath = join(directory, 'wrangler.json')
  await writeFile(configPath, JSON.stringify({
    name: 'beeready-export-test',
    compatibility_date: '2026-12-01',
    r2_buckets: ['normal', 'retry', 'race', 'invalid', 'original'].map((binding) => ({ binding, bucket_name: binding })),
  }))
  proxy = await getPlatformProxy({ configPath, persist: false, remoteBindings: false })
})
afterAll(async () => {
  await proxy?.dispose()
  if (directory) await rm(directory, { recursive: true, force: true })
})

describe('release to R2', () => {
  it('seeds all 100 published questions at v2 and publishes changed packs without replacing prior versions', async () => {
    const bucket = proxy.env.normal!
    expect(await publishContent(bucket, async () => docs())).toMatchObject({ catalogVersion: 2, questions: 100 })
    expect(await (await bucket.get(keyedPackKey(path)))?.json()).toEqual(SOURCE_PACKS[path])
    const pub = await (await bucket.get(publicPackKey(path)))?.json()
    expect(pub).toEqual(toPublicPack(SOURCE_PACKS[path]!))
    expect(answerFieldPaths(pub)).toEqual([])
    expect((await readLive(bucket))?.snapshot.catalog.fixture).toBeUndefined()
    expect(await pointer(bucket)).toMatchObject({ version: 2, released: [2] })
    expect(await publishContent(bucket, async () => docs())).toMatchObject({ catalogVersion: 2, changedPacks: [] })

    const changed = docs()
    changed[0]!.explanation = 'คำอธิบายที่ตรวจแล้ว'
    const updatedPath = path.replace('.v2.', '.v3.')
    expect(await publishContent(bucket, async () => changed)).toMatchObject({ catalogVersion: 3, changedPacks: [updatedPath] })
    expect((await readLive(bucket))?.snapshot.packs[updatedPath]?.questions[0]?.explanation).toBe(changed[0]!.explanation)
    expect(await (await bucket.get(keyedPackKey(path)))?.json()).toEqual(SOURCE_PACKS[path])
    expect(await bucket.get(publicPackKey(path))).not.toBeNull()
    expect(answerFieldPaths(await (await bucket.get(publicPackKey(updatedPath)))?.json())).toEqual([])
    // The pointer lists every completed release, so the Worker keeps serving v2 to saved sessions.
    expect(await pointer(bucket)).toMatchObject({ version: 3, released: [2, 3] })
  })

  it('releases v2 only when every pack is byte for byte the original release', async () => {
    const bucket = proxy.env.original!
    // The real original release is not the synthetic fixture.
    expect(Object.keys(INITIAL_RELEASE_SHA256).sort()).toEqual(Object.keys(SOURCE_PACKS).sort())
    await expect(actual.publishContent(bucket, async () => docs())).rejects.toThrow(/differs from the original release/)
    // The IDs, order and count are unchanged, but the correct choice moved: saved mock answers would
    // be scored against a key the learner never saw.
    const moved = docs()
    const m101 = moved.find((q) => q.questionId === 'm1-01')!
    m101.choices = [...m101.choices!].reverse()
    await expect(publishContent(bucket, async () => moved)).rejects.toThrow(`${mockPath}: differs from the original release`)
    const missing = docs().filter((q) => q.questionId !== 'm1-01')
    missing.push({ ...docs().find((q) => q.questionId === 'm1-01')!, questionId: 'm1-new' })
    await expect(publishContent(bucket, async () => missing)).rejects.toThrow(`${mockPath}: the first release needs every original question; publish m1-01`)
    expect(await bucket.get(CURRENT_CATALOG_KEY)).toBeNull()
    expect(await bucket.get(keyedPackKey(mockPath))).toBeNull()

    expect(await publishContent(bucket, async () => docs())).toMatchObject({ catalogVersion: 2 })
    // The edit goes out after v2, under a new version; v2 keeps the original.
    expect(await publishContent(bucket, async () => moved)).toMatchObject({ catalogVersion: 3, changedPacks: [mockPath.replace('.v2.', '.v3.')] })
    expect(await (await bucket.get(keyedPackKey(mockPath)))?.json()).toEqual(SOURCE_PACKS[mockPath])
  })

  it('leaves the pointer absent on an interrupted first release, and a retry releases only what is still approved', async () => {
    const bucket = proxy.env.retry!
    let failed = false
    const failOnce: ContentBucket = {
      get: bucket.get.bind(bucket),
      put: (...args: Parameters<R2Bucket['put']>) => {
        if (!failed && args[0] === publicPackKey(path)) {
          failed = true
          throw new Error('interrupted')
        }
        return bucket.put(...args)
      },
    }
    await expect(publishContent(failOnce, async () => docs())).rejects.toThrow('interrupted')
    expect(await bucket.get(CURRENT_CATALOG_KEY)).toBeNull()
    // The retry reads the questions published now: an edit or an unpublish since the interruption
    // stops it, rather than releasing what was approved before.
    const edited = docs()
    edited[0]!.explanation = 'changed after interruption'
    await expect(publishContent(bucket, async () => edited)).rejects.toThrow(/differs from the original release/)
    await expect(publishContent(bucket, async () => docs().slice(1))).rejects.toThrow()
    expect(await bucket.get(CURRENT_CATALOG_KEY)).toBeNull()
    expect(await publishContent(bucket, async () => docs())).toMatchObject({ catalogVersion: 2, questions: 100 })
    expect((await readLive(bucket))?.snapshot.packs[path]).toEqual(SOURCE_PACKS[path])
  })

  it('rejects an incomplete CMS snapshot and a nested answer field before activating a release', async () => {
    const bucket = proxy.env.invalid!
    await expect(publishContent(bucket, async () => docs().slice(1))).rejects.toThrow()
    const nested = docs()
    nested[0]!.table = { header: [], rows: [], explanation: 'private' }
    await expect(publishContent(bucket, async () => nested)).rejects.toThrow(/answer field/)
    expect(await bucket.get(CURRENT_CATALOG_KEY)).toBeNull()
  })

  it('lets only one concurrent release advance the live pointer', async () => {
    const bucket = proxy.env.race!
    await publishContent(bucket, async () => docs())
    let entered = 0
    let release!: () => void
    const barrier = new Promise<void>((resolve) => { release = resolve })
    const launch = (explanation: string) => publishContent(bucket, async () => {
      if (++entered === 2) release()
      await barrier
      const edited = docs()
      edited[0]!.explanation = explanation
      return edited
    })
    const results = await Promise.allSettled([launch('first'), launch('second')])
    const winner = results.find((result) => result.status === 'fulfilled')
    const loser = results.find((result) => result.status === 'rejected')
    expect(loser?.reason).toBeInstanceOf(PublishConflict)
    expect((await readLive(bucket))?.snapshot.catalog.version).toBe(winner?.value.catalogVersion)
  })
})

const { auth, find, publish } = vi.hoisted(() => ({ auth: vi.fn(), find: vi.fn(), publish: vi.fn() }))
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('payload', () => ({ getPayload: async () => ({ auth, find }) }))
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: async () => ({ env: { CONTENT_DEV: {} } }) }))
vi.mock('../src/lib/content-publish', async (load) => ({
  ...(await load<typeof import('../src/lib/content-publish')>()),
  publishContent: (...args: unknown[]) => publish(...args),
}))

describe('admin export route', () => {
  const url = 'https://admin.example.com/api/export?mode=dev'
  it('requires an admin for preview and mutations, and requires a same-origin publish', async () => {
    const { GET, POST } = await import('../src/app/api/export/route')
    for (const [user, status] of [[null, 401], [{ role: 'editor' }, 403], [{ role: 'reviewer' }, 403]] as const) {
      auth.mockResolvedValue({ user })
      expect((await GET(new Request(url))).status).toBe(status)
      expect((await POST(new Request(url, { method: 'POST', headers: { Origin: 'https://admin.example.com' } }))).status).toBe(status)
    }
    auth.mockResolvedValue({ user: { role: 'admin' } })
    expect((await POST(new Request(url, { method: 'POST', headers: { Origin: 'https://other.example.com' } }))).status).toBe(403)
    expect(publish).not.toHaveBeenCalled()
  })

  it('exports a private, complete published snapshot and launches an authenticated same-origin publish', async () => {
    const { GET, POST } = await import('../src/app/api/export/route')
    auth.mockResolvedValue({ user: { role: 'admin' } })
    find.mockResolvedValue({ docs: docs() })
    const response = await GET(new Request(url))
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await response.json()).toMatchObject({ catalogVersion: 2, packs: expect.arrayContaining([{ path, pack: SOURCE_PACKS[path] }]) })
    expect(find.mock.calls.at(-1)?.[0].where).toEqual({ status: { equals: 'published' } })
    publish.mockResolvedValue({ catalogVersion: 2 })
    expect((await POST(new Request(url, { method: 'POST', headers: { Origin: 'https://admin.example.com' } }))).status).toBe(200)
    expect(publish).toHaveBeenCalledOnce()
  })

  it('previews a bank that replaced an original question, which only the first release must keep', async () => {
    const { GET } = await import('../src/app/api/export/route')
    auth.mockResolvedValue({ user: { role: 'admin' } })
    const replaced = docs().filter((q) => q.questionId !== 'm1-01')
    replaced.push({ ...docs().find((q) => q.questionId === 'm1-01')!, questionId: 'm1-31', explanation: 'ข้อใหม่ที่อนุมัติแล้ว' })
    find.mockResolvedValue({ docs: replaced })
    const response = await GET(new Request(url))
    expect(response.status).toBe(200)
    const { packs } = await response.json() as { packs: { path: string; pack: { questions: { id: string }[] } }[] }
    const mock = packs.find((entry) => entry.path === mockPath)!.pack.questions.map((q) => q.id)
    expect(mock).toHaveLength(30)
    expect(mock).toContain('m1-31')
    expect(mock).not.toContain('m1-01')
  })
})
