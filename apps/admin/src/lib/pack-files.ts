/**
 * File side of the pack export and import (Node.js/Bun only: used by scripts/*-packs.ts and tests,
 * never by the Worker). Source packs, with the answer key, live in content/packs/<exam>/; the
 * catalog is apps/app/public/packs/catalog.v1.json. The only file this module writes under
 * apps/app/public/packs is the catalog. The public packs (no answers) are written by
 * `bun run packs` (scripts/build-packs.ts), which exportPacks runs at the end.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ANSWER_FIELDS, type Catalog, type KeyedPack } from '@beeready/shared'

import { type CmsQuestion, ExportError, formatPackJson, planExport } from './packs'

export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
export const CATALOG_FILE = 'apps/app/public/packs/catalog.v1.json'
export const PUBLIC_PACKS_DIR = 'apps/app/public/packs'
export const SOURCE_PACKS_DIR = 'content/packs'

/**
 * Files that import source packs by file name. When an export writes a new version, the old file
 * name in these files is replaced with the new one, so the Worker and GET /api/export keep using
 * the current pack.
 */
export const PACK_IMPORTERS = ['apps/worker/src/content.ts', 'apps/worker/test/helpers.ts', 'apps/admin/src/lib/source-packs.ts']

const PACK_PATH = /^\/packs\/[a-z0-9-]+\/[a-z0-9-]+\.v\d+\.json$/

/** content/packs file of a catalog pack path such as /packs/ocsc-a/analytic.v2.json. */
export function sourceFile(root: string, packPath: string): string {
  if (!PACK_PATH.test(packPath)) throw new ExportError(`unexpected pack path ${packPath}`)
  return join(root, 'content', packPath)
}

/** Refuses any write into apps/app/public/packs other than the catalog: public packs come from `bun run packs`. */
function assertWritable(root: string, file: string) {
  const publicDir = resolve(root, PUBLIC_PACKS_DIR) + sep
  const target = resolve(file)
  if (target.startsWith(publicDir) && target !== resolve(root, CATALOG_FILE)) {
    throw new ExportError(`refusing to write ${relative(root, target)}: public packs are written only by \`bun run packs\``)
  }
}

export function readCatalog(root = REPO_ROOT): Catalog {
  return JSON.parse(readFileSync(join(root, CATALOG_FILE), 'utf8')) as Catalog
}

export function readSourcePack(root: string, packPath: string): KeyedPack | undefined {
  const file = sourceFile(root, packPath)
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as KeyedPack) : undefined
}

/** Runs `bun run packs` (scripts/build-packs.ts) in `root`: rewrites the public packs without answers. */
export function buildPublicPacks(root = REPO_ROOT, args: string[] = []) {
  const bun = process.versions.bun ? process.execPath : 'bun'
  const run = spawnSync(bun, ['scripts/build-packs.ts', ...args], { cwd: root, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`bun run packs${args.length ? ` ${args.join(' ')}` : ''} failed:\n${run.stdout}${run.stderr}`)
  return run.stdout
}

export interface ExportResult {
  changes: { examId: string; subjectId?: string; mockId?: string; from: string; to: string }[]
  unchanged: string[]
  /** Repository-relative files written or removed. */
  written: string[]
  removed: string[]
}

/**
 * Writes published CMS questions as new versions of the source packs in content/packs, points the
 * catalog (and the files in PACK_IMPORTERS) at them, removes the versions they replace, and then
 * runs `bun run packs` so apps/app/public/packs is rebuilt without answers. Nothing is written when
 * the questions fail validation or would drop a question the catalog uses.
 */
export function exportPacks(options: { questions: CmsQuestion[]; root?: string; buildPublic?: boolean; log?: (line: string) => void }): ExportResult {
  const root = options.root ?? REPO_ROOT
  const log = options.log ?? (() => {})
  const catalogFile = join(root, CATALOG_FILE)
  const catalogText = readFileSync(catalogFile, 'utf8')
  const catalog = JSON.parse(catalogText) as Catalog
  const plan = planExport(catalog, (path) => readSourcePack(root, path), options.questions)
  const result: ExportResult = { changes: plan.changes.map(({ pack: _pack, ...c }) => c), unchanged: plan.unchanged, written: [], removed: [] }
  if (!plan.changes.length) {
    log('No pack changed: the published questions match content/packs.')
    return result
  }

  // The catalog is hand-formatted: change only the pack paths and the version, then check the result.
  let nextCatalog = catalogText.replace(/^(\{\s*"version":\s*)\d+/, `$1${plan.catalog.version}`)
  for (const { from, to } of plan.changes) {
    if (nextCatalog.split(`"${from}"`).length !== 2) throw new ExportError(`${CATALOG_FILE} must name ${from} exactly once`)
    nextCatalog = nextCatalog.replace(`"${from}"`, `"${to}"`)
  }
  if (JSON.stringify(JSON.parse(nextCatalog)) !== JSON.stringify(plan.catalog)) throw new ExportError(`could not update ${CATALOG_FILE} in place`)

  const write = (file: string, text: string) => {
    assertWritable(root, file)
    writeFileSync(file, text)
    result.written.push(relative(root, file))
  }
  for (const { from, to, pack } of plan.changes) {
    write(sourceFile(root, to), `${formatPackJson(pack)}\n`)
    rmSync(sourceFile(root, from))
    result.removed.push(relative(root, sourceFile(root, from)))
  }
  write(catalogFile, nextCatalog)
  for (const rel of PACK_IMPORTERS) {
    const file = join(root, rel)
    if (!existsSync(file)) continue
    const text = readFileSync(file, 'utf8')
    const updated = plan.changes.reduce((t, { from, to }) => t.replaceAll(from, to), text)
    if (updated !== text) write(file, updated)
  }
  for (const c of result.changes) log(`${c.examId}/${c.subjectId ?? c.mockId}: content${c.from} -> content${c.to}`)
  for (const path of result.unchanged) log(`unchanged: content${path}`)

  if (options.buildPublic !== false) {
    const out = buildPublicPacks(root).trim()
    if (out) log(out)
  }
  return result
}

/** Every pack path of the catalog: subject packs, then mock packs. */
export function catalogPackPaths(catalog: Catalog): string[] {
  return catalog.exams.flatMap((e) => [...(e.subjects ?? []).map((s) => s.pack), ...(e.mocks ?? []).map((m) => m.pack)])
}

/** Answer fields (answerIndex, explanation) anywhere in the JSON files under apps/app/public/packs. */
export function publicAnswerFields(root = REPO_ROOT): string[] {
  const found: string[] = []
  const walk = (value: unknown, where: string) => {
    if (Array.isArray(value)) return value.forEach((v, i) => walk(v, `${where}[${i}]`))
    if (!value || typeof value !== 'object') return
    for (const [k, v] of Object.entries(value)) {
      if ((ANSWER_FIELDS as readonly string[]).includes(k)) found.push(`${where}.${k}`)
      walk(v, `${where}.${k}`)
    }
  }
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]))
  for (const file of files(join(root, PUBLIC_PACKS_DIR)).filter((f) => f.endsWith('.json'))) {
    walk(JSON.parse(readFileSync(file, 'utf8')), relative(root, file))
  }
  return found
}

export interface PackPreview {
  /** content/packs file, repository-relative. */
  file: string
  questions: number
  /** The published questions rebuild this file byte for byte. */
  identical: boolean
  /** Why not, when it is not identical. */
  reason?: string
}

/**
 * The round trip, without writing anything: whether the published CMS questions rebuild every
 * catalog pack in content/packs byte for byte (same version, ids, order and fields). Throws
 * ExportError when the questions fail validation, as an export would.
 */
export function previewPacks(options: { questions: CmsQuestion[]; root?: string }): PackPreview[] {
  const root = options.root ?? REPO_ROOT
  const catalog = readCatalog(root)
  const plan = planExport(catalog, (path) => readSourcePack(root, path), options.questions)
  const reproduced = new Map(plan.reproduced.map((r) => [r.path, r.pack]))
  const changed = new Map(plan.changes.map((c) => [c.from, c]))
  return catalogPackPaths(catalog).map((path) => {
    const file = relative(root, sourceFile(root, path))
    const pack = reproduced.get(path)
    if (!pack) {
      const change = changed.get(path)
      return change
        ? { file, questions: change.pack.questions.length, identical: false, reason: `the published questions differ: an export would write content${change.to}` }
        : { file, questions: 0, identical: false, reason: 'no published question belongs to this pack' }
    }
    const text = `${formatPackJson(pack)}\n`
    const identical = text === readFileSync(sourceFile(root, path), 'utf8')
    return { file, questions: pack.questions.length, identical, ...(identical ? {} : { reason: 'same questions, but the file text differs' }) }
  })
}
