/** Checks the bound remote bucket before any deploy or migration changes live state. */
import { type Catalog, type CurrentCatalog, type KeyedPack, CURRENT_CATALOG_KEY, answerFieldPaths, catalogKey, catalogPackPaths, contentProblems, isCatalogVersion, keyedPackKey, publicPackJson, publicPackKey } from '@beeready/shared'

import { contentConfig } from './content-config'

const mode = Bun.argv[2]
if (mode !== 'dev' && mode !== 'staging') throw new Error('Usage: bun scripts/content-preflight.ts dev|staging')
const { accountId, bucket } = await contentConfig(mode)
const token = process.env.CLOUDFLARE_API_TOKEN
if (!token) throw new Error('CLOUDFLARE_API_TOKEN with Workers R2 Storage Read is required')
if (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_ACCOUNT_ID !== accountId) {
  throw new Error('CLOUDFLARE_ACCOUNT_ID differs from the app Worker configuration')
}
const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/r2/buckets/${bucket}/objects/`
async function read(key: string) {
  const response = await fetch(base + key.split('/').map(encodeURIComponent).join('/'), {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw new Error(`${key} could not be read (HTTP ${response.status})`)
  return response.text()
}

try {
  const { version } = JSON.parse(await read(CURRENT_CATALOG_KEY)) as CurrentCatalog
  if (!isCatalogVersion(version)) throw new Error('Invalid live catalog pointer')
  const catalog = JSON.parse(await read(catalogKey(version))) as Catalog
  if (catalog.version !== version || catalog.fixture || answerFieldPaths(catalog).length) throw new Error('Expected a matching, real content catalog')
  const paths = [...new Set(catalogPackPaths(catalog))]
  if (!paths.length) throw new Error('Catalog has no packs')
  const packs = new Map(await Promise.all(paths.map(async (path) =>
    [path, JSON.parse(await read(keyedPackKey(path))) as KeyedPack] as const,
  )))
  if (contentProblems(catalog, (path) => packs.get(path), 'keyed').length) throw new Error('Invalid keyed packs')
  await Promise.all(paths.map(async (path) => {
    if (await read(publicPackKey(path)) !== publicPackJson(packs.get(path)!)) throw new Error(`Public pack does not match ${path}`)
  }))
  console.log(`Content ready in ${bucket}: catalog v${version} and ${paths.length} packs`)
} catch (error) {
  // JSON parsing errors may contain keyed content, so never print their text.
  const detail = error instanceof SyntaxError ? 'Invalid JSON' : error instanceof Error ? error.message : 'Unknown error'
  console.error(`Content preflight failed for ${bucket}: ${detail}. Seed or repair the bucket (ADMIN.md). The app Worker was not deployed.`)
  process.exitCode = 1
}
