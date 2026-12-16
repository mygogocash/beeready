import configPromise from '@payload-config'
import { getPayload } from 'payload'

import { hasRole } from '@/access'
import { exportPreview } from '@/lib/export-preview'
import { ExportError } from '@/lib/packs'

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
  try {
    return Response.json(await exportPreview(payload, user, new URL(request.url).searchParams.get('subject')))
  } catch (error) {
    if (error instanceof ExportError) return Response.json({ error: error.message }, { status: 422 })
    throw error
  }
}
