/** Seeds only the local R2 simulation, from the fixture or an authenticated admin export file. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getPlatformProxy } from 'wrangler'
import { type Catalog, type KeyedPack, CURRENT_CATALOG_KEY, catalogKey, catalogPackPaths, contentProblems, keyedPackKey, publicPackJson, publicPackKey } from '@beeready/shared'

import { contentConfig, workerRoot } from './content-config'

type Export = { catalog: Catalog; packs: { path: string; pack: KeyedPack }[] }
const [file, ...extra] = Bun.argv.slice(2)
if (extra.length || (file && !file.startsWith('/'))) throw new Error('Usage: bun run content:seed [/absolute/path/to/private-export.json]')
const fixture = join(workerRoot, '../../content/fixture')
const snapshot: Export = file ? await Bun.file(file).json() : await (async () => {
  const catalog = await Bun.file(join(fixture, 'catalog.json')).json() as Catalog
  const packs = await Promise.all(catalogPackPaths(catalog).map(async (path) => ({
    path,
    pack: await Bun.file(join(fixture, path)).json() as KeyedPack,
  })))
  return { catalog, packs }
})()
const byPath = new Map(snapshot.packs.map(({ path, pack }) => [path, pack]))
const paths = [...new Set(catalogPackPaths(snapshot.catalog))]
const problems = contentProblems(snapshot.catalog, (path) => byPath.get(path), 'keyed')
if (problems.length || paths.length !== byPath.size || byPath.size !== snapshot.packs.length || !paths.length) {
  throw new Error(`Invalid snapshot: ${problems.join('; ') || 'unexpected packs'}`)
}

const { bucket } = await contentConfig()
const directory = await mkdtemp(join(tmpdir(), 'beeready-r2-'))
try {
  const configPath = join(directory, 'wrangler.json')
  await Bun.write(configPath, JSON.stringify({
    name: 'beeready-local-content',
    compatibility_date: '2026-12-01',
    r2_buckets: [{ binding: 'CONTENT', bucket_name: bucket }],
  }))
  const proxy = await getPlatformProxy<{ CONTENT: R2Bucket }>({
    configPath,
    persist: { path: join(workerRoot, '.cloudflare/state/v3') },
    remoteBindings: false,
  })
  try {
    const { CONTENT } = proxy.env
    const pointer = await CONTENT.get(CURRENT_CATALOG_KEY)
    if (pointer && (await pointer.json<{ version: number }>()).version !== snapshot.catalog.version) {
      throw new Error('Local bucket already has a different live version. Use a fresh local state directory.')
    }
    const options = { httpMetadata: { contentType: 'application/json' }, onlyIf: new Headers({ 'If-None-Match': '*' }) }
    async function put(key: string, text: string) {
      if (await CONTENT.put(key, text, options)) return
      if (await (await CONTENT.get(key))?.text() !== text) throw new Error(`Local content conflicts at ${key}. Use a fresh local state directory.`)
    }
    for (const path of paths) {
      const pack = byPath.get(path)!
      await put(keyedPackKey(path), JSON.stringify(pack))
      await put(publicPackKey(path), publicPackJson(pack))
    }
    await put(catalogKey(snapshot.catalog.version), JSON.stringify(snapshot.catalog))
    if (!pointer) {
      const { version } = snapshot.catalog
      await put(CURRENT_CATALOG_KEY, JSON.stringify({ version, publishedAt: new Date().toISOString(), released: [version] }))
    }
    console.log(`Seeded local ${bucket}, catalog v${snapshot.catalog.version} (${paths.length} packs)`)
  } finally {
    await proxy.dispose()
  }
} finally {
  await rm(directory, { recursive: true, force: true })
}
