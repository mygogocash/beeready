/**
 * The current source packs (content/packs, with the answer key) of the catalog's subjects and mock
 * exams, keyed by catalog path. Server only: GET /api/export uses them to keep each pack's id and
 * title and to number the next version. `export:packs` rewrites these imports when it writes a new version, and
 * test/export.test.ts fails if they stop matching the catalog.
 */
import type { KeyedPack } from '@beeready/shared'

const LOADERS: Readonly<Record<string, () => Promise<{ default: unknown }>>> = {
  '/packs/ocsc-a/analytic.v2.json': () => import('../../../../content/packs/ocsc-a/analytic.v2.json'),
  '/packs/ocsc-a/civil.v2.json': () => import('../../../../content/packs/ocsc-a/civil.v2.json'),
  '/packs/ocsc-a/english.v2.json': () => import('../../../../content/packs/ocsc-a/english.v2.json'),
  '/packs/ocsc-a/mock-1.v2.json': () => import('../../../../content/packs/ocsc-a/mock-1.v2.json'),
}

export const SOURCE_PACK_PATHS: readonly string[] = Object.keys(LOADERS)

const cache = new Map<string, Promise<KeyedPack>>()

export function loadSourcePack(path: string): Promise<KeyedPack | undefined> {
  const loader = Object.hasOwn(LOADERS, path) ? LOADERS[path] : undefined
  if (!loader) return Promise.resolve(undefined)
  let pending = cache.get(path)
  if (!pending) {
    pending = loader().then((m) => ((m as { default?: unknown }).default ?? m) as KeyedPack)
    pending.catch(() => {
      cache.delete(path)
    })
    cache.set(path, pending)
  }
  return pending
}

export async function loadSourcePacks(): Promise<Readonly<Record<string, KeyedPack>>> {
  const entries = await Promise.all(SOURCE_PACK_PATHS.map(async (path) => [path, (await loadSourcePack(path))!] as const))
  return Object.fromEntries(entries)
}
