import {
  type Catalog,
  type CurrentCatalog,
  type KeyedPack,
  CURRENT_CATALOG_KEY,
  answerFieldPaths,
  catalogKey,
  catalogPackPaths,
  contentProblems,
  isCatalogVersion,
  keyedPackKey,
  packPathVersion,
  publicPackJson,
  publicPackKey,
} from '@beeready/shared'

import fixtureCatalog from '../../../../content/fixture/catalog.json'
import { type CmsQuestion, ExportError, nextPackPath, planExport } from './packs'
import { SOURCE_PACKS } from './source-packs'

export type ContentBucket = Pick<R2Bucket, 'get' | 'put'>

interface Snapshot {
  catalog: Catalog
  packs: Record<string, KeyedPack>
}

const newObject = new Headers({ 'If-None-Match': '*' })
const metadata = { contentType: 'application/json' }
const bootstrapKey = 'keyed/bootstrap.json'

function validate({ catalog, packs }: Snapshot) {
  const problems = contentProblems(catalog, (path) => packs[path], 'keyed')
  for (const path of catalogPackPaths(catalog)) {
    const pack = packs[path]
    if (pack && answerFieldPaths(JSON.parse(publicPackJson(pack))).length) problems.push(`${path}: nested answer field in public pack`)
  }
  if (problems.length) throw new ExportError(problems.join('\n'))
}

export function bootstrapSnapshot(questions: CmsQuestion[], templates = SOURCE_PACKS): Snapshot {
  const { fixture: _fixture, ...catalog } = fixtureCatalog as Catalog
  const plan = planExport(catalog, (path) => templates[path], questions)
  const packs: Record<string, KeyedPack> = Object.fromEntries([
    ...plan.reproduced.map(({ path, pack }) => [path, pack]),
    ...plan.changes.map(({ from, pack }) => [from, { ...pack, version: templates[from]!.version }]),
  ])
  for (const path of catalogPackPaths(catalog)) {
    const ids = new Set(packs[path]?.questions.map((question) => question.id))
    if (templates[path]?.questions.some((question) => !ids.has(question.id))) {
      throw new ExportError(`${path}: all original questions must be published for the first release`)
    }
  }
  const snapshot = { catalog, packs }
  validate(snapshot)
  return snapshot
}

async function readRequired<T>(bucket: ContentBucket, key: string): Promise<T> {
  const object = await bucket.get(key)
  if (!object) throw new ExportError(`Content bucket is missing ${key}`)
  return object.json<T>()
}

export async function readLive(bucket: ContentBucket) {
  const pointer = await bucket.get(CURRENT_CATALOG_KEY)
  if (!pointer) return null
  const { version } = await pointer.json<CurrentCatalog>()
  if (!isCatalogVersion(version)) throw new ExportError('Invalid live catalog version')
  const catalog = await readRequired<Catalog>(bucket, catalogKey(version))
  if (catalog.version !== version) throw new ExportError('Live catalog version does not match the pointer')
  const packs = Object.fromEntries(await Promise.all(catalogPackPaths(catalog).map(async (path) =>
    [path, await readRequired<KeyedPack>(bucket, keyedPackKey(path))] as const,
  )))
  const snapshot = { catalog, packs }
  validate(snapshot)
  return { snapshot, etag: pointer.httpEtag }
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

async function changePointer(bucket: ContentBucket, version: number, etag?: string) {
  const body: CurrentCatalog = { version, publishedAt: new Date().toISOString() }
  const onlyIf = etag ? new Headers({ 'If-Match': etag }) : newObject
  if (!await bucket.put(CURRENT_CATALOG_KEY, JSON.stringify(body), { onlyIf, httpMetadata: metadata })) {
    throw new PublishConflict()
  }
}

export class PublishConflict extends Error {
  constructor() {
    super('Another release changed the live catalog. Preview the latest release and retry.')
  }
}

export async function publishContent(bucket: ContentBucket, readQuestions: () => Promise<CmsQuestion[]>) {
  const live = await readLive(bucket)
  const questions = await readQuestions()
  if (!live) {
    // Persist the first snapshot so a retry can finish the exact same v2 even if the CMS changed.
    // v2 pack paths were used before R2, including in saved mock sessions.
    let saved = await bucket.get(bootstrapKey)
    if (!saved) {
      const candidate = bootstrapSnapshot(questions)
      await bucket.put(bootstrapKey, JSON.stringify(candidate), { onlyIf: newObject, httpMetadata: metadata })
      saved = await bucket.get(bootstrapKey)
    }
    if (!saved) throw new ExportError('Could not reserve the initial release')
    const snapshot = await saved.json<Snapshot>()
    validate(snapshot)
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
  await changePointer(bucket, version, live.etag)
  return { catalogVersion: version, changedPacks: updated.map(({ path }) => path), questions: questionCount }
}
