/** Synthetic fixture files used by the local Payload import and its tests. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { type Catalog, type KeyedPack, isPackPath } from '@beeready/shared'

export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

export function readCatalog(root = REPO_ROOT): Catalog {
  return JSON.parse(readFileSync(join(root, 'content/fixture/catalog.json'), 'utf8')) as Catalog
}

export function readSourcePack(root: string, packPath: string): KeyedPack | undefined {
  if (!isPackPath(packPath)) throw new Error(`Unexpected pack path ${packPath}`)
  const file = join(root, 'content/fixture', packPath)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as KeyedPack : undefined
}
