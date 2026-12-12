/**
 * Checks the bound remote bucket before any deploy or migration changes live state. It reads with
 * CLOUDFLARE_API_TOKEN (Workers R2 Storage Read) when set, as CI does, and otherwise through the cf
 * CLI's signed-in session (`bunx cf auth login`), as provision.sh does.
 */
import { type Catalog, type KeyedPack, CURRENT_CATALOG_KEY, answerFieldPaths, catalogKey, catalogPackPaths, contentProblems, keyedPackKey, parseCurrentCatalog, publicPackJson, publicPackKey } from '@beeready/shared'

import { contentConfig, workerRoot } from './content-config'

const mode = Bun.argv[2]
if (mode !== 'dev' && mode !== 'staging') throw new Error('Usage: bun scripts/content-preflight.ts dev|staging')
const { accountId, bucket } = await contentConfig(mode)
const token = process.env.CLOUDFLARE_API_TOKEN
if (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_ACCOUNT_ID !== accountId) {
  throw new Error('CLOUDFLARE_ACCOUNT_ID differs from the app Worker configuration')
}
const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/r2/buckets/${bucket}/objects/`
async function readWithToken(key: string) {
  const response = await fetch(base + key.split('/').map(encodeURIComponent).join('/'), {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw new Error(`${key} could not be read (HTTP ${response.status})`)
  return response.text()
}
/** One object through `cf r2 objects get`, which prints only the body; its errors are not printed (they could quote the request). */
async function readWithCf(key: string) {
  const cf = Bun.spawn(['bunx', 'cf', 'r2', 'objects', 'get', key, '--bucket-name', bucket, '--text', '--quiet'], {
    cwd: workerRoot,
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: accountId },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const timer = setTimeout(() => cf.kill(), 60_000)
  const [text, code] = await Promise.all([new Response(cf.stdout).text(), cf.exited, new Response(cf.stderr).text()])
  clearTimeout(timer)
  if (code !== 0) throw new Error(`${key} could not be read with the cf session (exit ${code}); run \`bunx cf auth login\` or set CLOUDFLARE_API_TOKEN`)
  return text
}
const read = token ? readWithToken : readWithCf

try {
  const pointer = parseCurrentCatalog(JSON.parse(await read(CURRENT_CATALOG_KEY)))
  if (!pointer) throw new Error('Invalid live catalog pointer')
  const { version } = pointer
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
