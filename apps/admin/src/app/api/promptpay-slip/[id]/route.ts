import configPromise from '@payload-config'
import { getPayload } from 'payload'

import { hasRole } from '@/access'
import { fetchPromptPaySlip, isValidOrderId } from '@/lib/promptpay-queue'

const NO_STORE = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
}

/**
 * Proxies a learner's uploaded PromptPay slip image from the app Worker for a signed-in admin.
 * Keeps `SETTINGS_WRITE_TOKEN` strictly on the server and prevents browser caching or sniffing.
 */
export const GET = async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const payload = await getPayload({ config: configPromise })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return Response.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE })
  if (!hasRole(user, 'admin')) return Response.json({ error: 'Admin access required' }, { status: 403, headers: NO_STORE })

  const { id } = await context.params
  if (!isValidOrderId(id)) {
    return Response.json({ error: 'Invalid order ID' }, { status: 400, headers: NO_STORE })
  }

  const result = await fetchPromptPaySlip(process.env as Record<string, string | undefined>, id)
  if (result.state === 'off') {
    return Response.json({ error: 'PromptPay review queue is not configured' }, { status: 503, headers: NO_STORE })
  }
  if (result.state === 'error') {
    const status = result.status === 404 ? 404 : result.status === 400 ? 400 : 502
    return Response.json({ error: result.message }, { status, headers: NO_STORE })
  }

  const headers: Record<string, string> = {
    'Content-Type': result.contentType,
    ...NO_STORE,
  }
  if (result.contentType === 'image/heic') {
    headers['Content-Disposition'] = `attachment; filename="${id}.heic"`
  }

  return new Response(result.bytes, {
    status: 200,
    headers,
  })
}
