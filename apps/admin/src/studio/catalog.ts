import { MOCK_OPTIONS } from '../collections/Questions'
import type { Catalog } from './components/question-form'
import type { Staff } from './server'

const CATALOG_TTL_MS = 60_000

type CatalogCacheEntry = { data: Catalog; expiresAt: number; epoch: number }

const catalogCache = new WeakMap<object, CatalogCacheEntry>()
let catalogEpoch = 0

/** Clears the cached catalog for one Payload instance, or all cached entries when omitted. */
export function invalidateCatalogCache(payload?: object): void {
  if (payload) {
    catalogCache.delete(payload)
  } else {
    catalogEpoch += 1
  }
}

const asStaff = (staff: Staff) => ({ user: staff.user, overrideAccess: false as const })
const relId = (v: unknown) => (v && typeof v === 'object' ? ((v as { id: number }).id ?? null) : ((v as number | null) ?? null))

/** Exams, subjects and topics for the placement pickers (every role reads the catalog). */
export async function loadCatalog(staff: Staff): Promise<Catalog> {
  const key = staff.payload
  const now = Date.now()
  const cached = catalogCache.get(key)
  if (cached && cached.epoch === catalogEpoch && cached.expiresAt > now) {
    return cached.data
  }
  const epoch = catalogEpoch
  const [exams, subjects, topics] = await Promise.all([
    staff.payload.find({ collection: 'exams', pagination: false, depth: 0, sort: 'examId', ...asStaff(staff) }),
    staff.payload.find({ collection: 'subjects', pagination: false, depth: 0, sort: 'subjectId', ...asStaff(staff) }),
    staff.payload.find({ collection: 'topics', pagination: false, depth: 0, sort: 'topicId', ...asStaff(staff) }),
  ])
  const subjectRows = subjects.docs.map((s) => ({ id: s.id, label: s.shortTitle || s.title, exam: relId(s.exam) }))
  const used = new Set(subjectRows.map((s) => s.exam))
  const data: Catalog = {
    // Exams with subjects first: a question can only be placed in one of those.
    exams: exams.docs
      .map((e) => ({ id: e.id, label: used.has(e.id) ? e.title : `${e.title} (no subjects yet)` }))
      .sort((a, b) => Number(!used.has(a.id)) - Number(!used.has(b.id))),
    subjects: subjectRows,
    topics: topics.docs.map((t) => ({ id: t.id, label: t.title, subject: relId(t.subject) })),
    mocks: MOCK_OPTIONS.map((m) => ({ value: m.value, label: m.label })),
  }
  // Avoid repopulating the cache with pre-invalidation data if invalidated while loading.
  if (catalogEpoch === epoch) {
    catalogCache.set(key, { data, expiresAt: Date.now() + CATALOG_TTL_MS, epoch })
  }
  return data
}
