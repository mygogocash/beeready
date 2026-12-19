import type { Catalog } from '@beeready/shared'
import configPromise from '@payload-config'
import { getPayload } from 'payload'

import { hasRole } from '@/access'
import { exportPreview } from '@/lib/export-preview'
import { ExportError } from '@/lib/packs'
import catalogJson from '../../../../../app/public/packs/catalog.v1.json'

const VALID_SUBJECTS = new Set(
  (catalogJson as unknown as Catalog).exams.flatMap((exam) => (exam.subjects ?? []).map((s) => s.id)),
)
const NO_STORE = { 'Cache-Control': 'no-store' }

/**
 * Preview of `export:packs` for a signed-in admin: the published questions as the next
 * versions of the source packs (KeyedPack, with the answer key, for content/packs). It writes
 * nothing; the browser's public packs are built from content/packs by `bun run packs`.
 * `?subject=<id>` limits it to that subject's practice pack (mock exams span every subject).
 */
export const GET = async (request: Request) => {
  const payload = await getPayload({ config: configPromise })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return Response.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE })
  if (!hasRole(user, 'admin')) return Response.json({ error: 'Admin access required' }, { status: 403, headers: NO_STORE })
  const subject = new URL(request.url).searchParams.get('subject')
  if (subject !== null && subject !== '' && !VALID_SUBJECTS.has(subject)) {
    return Response.json({ error: 'Unknown subject' }, { status: 404, headers: NO_STORE })
  }
  try {
    return Response.json(await exportPreview(payload, user, subject), { headers: NO_STORE })
  } catch (error) {
    if (error instanceof ExportError) return Response.json({ error: error.message }, { status: 422, headers: NO_STORE })
    throw error
  }
}
