import configPromise from '@payload-config'
import { getPayload } from 'payload'

import { hasRole } from '@/access'
import { fetchPassSlip, isPassSlipId } from '@/lib/pass-slips'
import { isHeicMime } from '@/lib/slip-bytes'

const NO_STORE = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "sandbox; default-src 'none'",
}

/** A slip kept as a financial record, for admins only. `?name=BR-2569-000012` downloads it under the receipt number. */
export const GET = async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const payload = await getPayload({ config: configPromise })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return Response.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE })
  if (!hasRole(user, 'admin')) return Response.json({ error: 'Admin access required' }, { status: 403, headers: NO_STORE })
  const { id } = await context.params
  if (!isPassSlipId(id)) return Response.json({ error: 'Not found' }, { status: 404, headers: NO_STORE })
  const r = await fetchPassSlip(process.env as Record<string, string | undefined>, id)
  if (r.ok === false) return Response.json({ error: 'Not available' }, { status: r.status, headers: NO_STORE })
  const asked = new URL(request.url).searchParams.get('name') ?? ''
  const name = /^BR-\d{4}-\d{6,}$/.test(asked) ? asked : null
  const headers: Record<string, string> = { 'Content-Type': r.type, ...NO_STORE }
  if (name || r.ext === 'heic' || isHeicMime(r.type)) headers['Content-Disposition'] = `attachment; filename="${name ?? id}.${r.ext}"`
  return new Response(r.bytes, { status: 200, headers })
}
