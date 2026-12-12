import configPromise from '@payload-config'
import type { Catalog } from '@beeready/shared'
import { getPayload } from 'payload'

import { hasRole } from '@/access'
import { type CmsQuestion, ExportError, planExport } from '@/lib/packs'
import { SOURCE_PACKS } from '@/lib/source-packs'
import catalogJson from '../../../../../app/public/packs/catalog.v1.json'

/**
 * Preview of `export:packs` for a signed-in admin: the published questions as the next
 * versions of the source packs (KeyedPack, with the answer key, for content/packs). It writes
 * nothing; the browser's public packs are built from content/packs by `bun run packs`.
 * `?subject=<id>` limits it to that subject's practice pack (mock exams span every subject).
 */
export const GET = async (request: Request) => {
  const payload = await getPayload({ config: configPromise })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return Response.json({ error: 'Authentication required' }, { status: 401 })
  if (!hasRole(user, 'admin')) return Response.json({ error: 'Admin access required' }, { status: 403 })
  const subjectId = new URL(request.url).searchParams.get('subject')
  const rows = await payload.find({
    collection: 'questions',
    where: { status: { equals: 'published' }, ...(subjectId ? { 'subject.subjectId': { equals: subjectId }, mock: { exists: false } } : {}) },
    pagination: false,
    depth: 2,
  })
  try {
    const plan = planExport(catalogJson as unknown as Catalog, (path) => SOURCE_PACKS[path], rows.docs as unknown as CmsQuestion[])
    return Response.json({
      catalogVersion: plan.catalog.version,
      packs: plan.changes.map(({ from, to, pack }) => ({ path: `content${to}`, replaces: `content${from}`, pack })),
      unchanged: plan.unchanged.map((path) => `content${path}`),
    })
  } catch (error) {
    if (error instanceof ExportError) return Response.json({ error: error.message }, { status: 422 })
    throw error
  }
}
