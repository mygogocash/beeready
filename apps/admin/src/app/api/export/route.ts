import { getCloudflareContext } from '@opennextjs/cloudflare'
import configPromise from '@payload-config'
import { getPayload } from 'payload'

import { hasRole } from '@/access'
import { exportSnapshot, publishContent, PublishConflict } from '@/lib/content-publish'
import { type CmsQuestion, ExportError } from '@/lib/packs'

export const dynamic = 'force-dynamic'

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

async function withAdmin(
  request: Request,
  handler: (readQuestions: () => Promise<CmsQuestion[]>) => Promise<Response>,
) {
  const payload = await getPayload({ config: configPromise })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return json({ error: 'Authentication required' }, 401)
  if (!hasRole(user, 'admin')) return json({ error: 'Admin access required' }, 403)
  try {
    return await handler(async () => {
      const rows = await payload.find({
        collection: 'questions',
        where: { status: { equals: 'published' } },
        pagination: false,
        depth: 2,
      })
      return rows.docs as unknown as CmsQuestion[]
    })
  } catch (error) {
    if (error instanceof ExportError) return json({ error: error.message }, 422)
    if (error instanceof PublishConflict) return json({ error: error.message }, 409)
    throw error
  }
}

/**
 * Private export for inspection or seeding the local Worker from the CMS. It applies the catalog's
 * rules but not the first-release ones (every original question, unchanged), which only the first
 * remote release needs.
 */
export const GET = (request: Request) => withAdmin(request, async (readQuestions) => {
  const { catalog, packs } = exportSnapshot(await readQuestions())
  const subject = new URL(request.url).searchParams.get('subject')
  return json({
    catalog,
    catalogVersion: catalog.version,
    packs: Object.entries(packs)
      .filter(([, pack]) => !subject || pack.subjectId === subject)
      .map(([path, pack]) => ({ path, pack })),
  })
})

/** Publish reviewed CMS questions to the selected private runtime bucket. */
export const POST = (request: Request) => withAdmin(request, async (readQuestions) => {
  if (request.headers.get('Origin') !== new URL(request.url).origin) return json({ error: 'Same-origin request required' }, 403)
  const mode = new URL(request.url).searchParams.get('mode')
  if (mode !== 'dev' && mode !== 'staging') return json({ error: 'Choose dev or staging' }, 400)
  const { env } = await getCloudflareContext({ async: true })
  const bucket = mode === 'dev' ? env.CONTENT_DEV : env.CONTENT_STAGING
  if (!bucket) return json({ error: 'Content R2 binding is missing' }, 503)
  return json(await publishContent(bucket, readQuestions))
})
