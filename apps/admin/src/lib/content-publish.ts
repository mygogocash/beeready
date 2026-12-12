import {
  type Catalog,
  type CurrentCatalog,
  type KeyedPack,
  CURRENT_CATALOG_KEY,
  answerFieldPaths,
  catalogKey,
  catalogPackPaths,
  contentProblems,
  keyedPackKey,
  packPathVersion,
  parseCurrentCatalog,
  publicPackJson,
  publicPackKey,
} from '@beeready/shared'

import fixtureCatalog from '../../../../content/fixture/catalog.json'
import { type CmsQuestion, ExportError, nextPackPath, planExport } from './packs'
import { INITIAL_RELEASE_SHA256, SOURCE_PACKS } from './source-packs'

export type ContentBucket = Pick<R2Bucket, 'get' | 'put'>

interface Snapshot {
  catalog: Catalog
  packs: Record<string, KeyedPack>
}

const newObject = new Headers({ 'If-None-Match': '*' })
const metadata = { contentType: 'application/json' }

function validate({ catalog, packs }: Snapshot) {
  const problems = contentProblems(catalog, (path) => packs[path], 'keyed')
  for (const path of catalogPackPaths(catalog)) {
    const pack = packs[path]
    if (pack && answerFieldPaths(JSON.parse(publicPackJson(pack))).length) problems.push(`${path}: nested answer field in public pack`)
  }
  if (problems.length) throw new ExportError(problems.join('\n'))
}

/**
 * The published CMS questions in the initial catalog's structure (v2 pack paths), validated: the
 * private preview of GET /api/export, and what bootstrapSnapshot() checks. It does not apply the
 * first-release rules, so a bank that replaced or edited original questions after the first
 * release can still be previewed and seeded locally.
 */
export function exportSnapshot(questions: CmsQuestion[], templates = SOURCE_PACKS): Snapshot {
  const { fixture: _fixture, ...catalog } = fixtureCatalog as Catalog
  const plan = planExport(catalog, (path) => templates[path], questions)
  const packs: Record<string, KeyedPack> = Object.fromEntries([
    ...plan.reproduced.map(({ path, pack }) => [path, pack]),
    ...plan.changes.map(({ from, pack }) => [from, { ...pack, version: templates[from]!.version }]),
  ])
  const snapshot = { catalog, packs }
  validate(snapshot)
  return snapshot
}

/** SHA-256 (hex) of a keyed pack as the publisher writes it to keyed/. */
export async function packDigest(pack: KeyedPack): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(pack)))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * The first release, catalog v2: exportSnapshot(), accepted only when every pack is byte for byte
 * the original release (`original`, SHA-256 by pack path). Matching IDs, order and counts is not
 * enough: a saved mock exam keeps positional choices, so an edited choice or answer under an
 * original ID would score it against content the learner never saw. Edits made in the CMS before
 * the first release are released after it, as a later version.
 */
export async function bootstrapSnapshot(questions: CmsQuestion[], original = INITIAL_RELEASE_SHA256, templates = SOURCE_PACKS): Promise<Snapshot> {
  const snapshot = exportSnapshot(questions, templates)
  const problems: string[] = []
  for (const path of catalogPackPaths(snapshot.catalog)) {
    const pack = snapshot.packs[path]!
    const ids = new Set(pack.questions.map((question) => question.id))
    const missing = templates[path]!.questions.filter((question) => !ids.has(question.id)).map((question) => question.id)
    if (missing.length) problems.push(`${path}: the first release needs every original question; publish ${missing.join(', ')}`)
    else if (await packDigest(pack) !== original[path]) {
      problems.push(`${path}: differs from the original release. Restore these questions in the CMS as they were imported and release them as v2 first; release the edits after that, as a later version`)
    }
  }
  if (problems.length) throw new ExportError(problems.join('\n'))
  return snapshot
}

async function readRequired<T>(bucket: ContentBucket, key: string): Promise<T> {
  const object = await bucket.get(key)
  if (!object) throw new ExportError(`Content bucket is missing ${key}`)
  return object.json<T>()
}

export async function readLive(bucket: ContentBucket) {
  const object = await bucket.get(CURRENT_CATALOG_KEY)
  if (!object) return null
  const pointer = parseCurrentCatalog(await object.json())
  if (!pointer) throw new ExportError('Invalid live catalog pointer')
  const { version, released } = pointer
  const catalog = await readRequired<Catalog>(bucket, catalogKey(version))
  if (catalog.version !== version) throw new ExportError('Live catalog version does not match the pointer')
  const packs = Object.fromEntries(await Promise.all(catalogPackPaths(catalog).map(async (path) =>
    [path, await readRequired<KeyedPack>(bucket, keyedPackKey(path))] as const,
  )))
  const snapshot = { catalog, packs }
  validate(snapshot)
  return { snapshot, etag: object.httpEtag, released }
}

async function putImmutable(bucket: ContentBucket, key: string, value: string) {
  if (await bucket.put(key, value, { onlyIf: newObject, httpMetadata: metadata })) return
  const existing = await bucket.get(key)
  if (!existing || await existing.text() !== value) throw new ExportError(`Version already exists with different content: ${key}`)
}

async function writePack(bucket: ContentBucket, path: string, pack: KeyedPack) {
  await putImmutable(bucket, keyedPackKey(path), JSON.stringify(pack))
  await putImmutable(bucket, publicPackKey(path), publicPackJson(pack))
}

/** Makes `version` live and lists it as released, in one conditional write: the commit point of a publish. */
async function changePointer(bucket: ContentBucket, version: number, live?: { etag: string; released: number[] }) {
  const body: CurrentCatalog = { version, publishedAt: new Date().toISOString(), released: [...(live?.released ?? []), version] }
  const onlyIf = live ? new Headers({ 'If-Match': live.etag }) : newObject
  if (!await bucket.put(CURRENT_CATALOG_KEY, JSON.stringify(body), { onlyIf, httpMetadata: metadata })) {
    throw new PublishConflict()
  }
}

export class PublishConflict extends Error {
  constructor() {
    super('Another release changed the live catalog. Preview the latest release and retry.')
  }
}

/**
 * Releases the published CMS questions to `bucket`. `original` is the first release's pack digests
 * (tests pass the synthetic fixture's).
 */
export async function publishContent(bucket: ContentBucket, readQuestions: () => Promise<CmsQuestion[]>, original = INITIAL_RELEASE_SHA256) {
  const live = await readLive(bucket)
  const questions = await readQuestions()
  if (!live) {
    // The first release keeps the v2 pack paths that saved mock sessions and legacy clients use.
    // Each attempt rebuilds it from the questions published now and checks it against the original
    // release, so a retry after an interrupted attempt writes the same objects again (putImmutable
    // accepts identical ones), and a question unpublished or edited meanwhile stops the release.
    const snapshot = await bootstrapSnapshot(questions, original)
    const paths = catalogPackPaths(snapshot.catalog)
    await Promise.all(paths.map((path) => writePack(bucket, path, snapshot.packs[path]!)))
    const { version } = snapshot.catalog
    await putImmutable(bucket, catalogKey(version), JSON.stringify(snapshot.catalog))
    await changePointer(bucket, version)
    return { catalogVersion: version, changedPacks: paths, questions: paths.reduce((n, path) => n + snapshot.packs[path]!.questions.length, 0) }
  }

  const { catalog, packs } = live.snapshot
  const plan = planExport(catalog, (path) => packs[path], questions)
  for (const path of catalogPackPaths(catalog)) {
    if (!plan.unchanged.includes(path) && !plan.changes.some((change) => change.from === path)) {
      throw new ExportError(`${path}: no published questions belong to this pack`)
    }
  }
  const questionCount = questions.length
  if (!plan.changes.length) return { catalogVersion: catalog.version, changedPacks: [], questions: questionCount }

  // Reserve a unique version before writing immutable objects. A retry skips versions of
  // interrupted publishes. The pointer CAS prevents a stale publisher from replacing a winner.
  let version = Math.max(catalog.version, ...Object.keys(packs).map((path) => packPathVersion(path)!)) + 1
  while (version <= 999_999_999 && !await bucket.put(`publish/v${version}`, '', { onlyIf: newObject })) version++
  if (version > 999_999_999) throw new ExportError('Content version limit reached')
  const changes = new Map(plan.changes.map(({ to, pack }) => [to, { path: nextPackPath(to, version), pack: { ...pack, version } }]))
  const next = plan.catalog
  next.version = version
  for (const exam of next.exams) {
    for (const entry of [...(exam.subjects ?? []), ...(exam.mocks ?? [])]) {
      entry.pack = changes.get(entry.pack)?.path ?? entry.pack
    }
  }
  const updated = [...changes.values()]
  validate({ catalog: next, packs: { ...packs, ...Object.fromEntries(updated.map(({ path, pack }) => [path, pack])) } })
  await Promise.all(updated.map(({ path, pack }) => writePack(bucket, path, pack)))
  await putImmutable(bucket, catalogKey(version), JSON.stringify(next))
  await changePointer(bucket, version, live)
  return { catalogVersion: version, changedPacks: updated.map(({ path }) => path), questions: questionCount }
}
