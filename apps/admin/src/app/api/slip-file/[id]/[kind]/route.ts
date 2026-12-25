import configPromise from '@payload-config'
import { getPayload } from 'payload'

import { hasRole } from '@/access'
import { isValidOrderId } from '@/lib/promptpay-queue'
import { isHeicMime } from '@/lib/slip-bytes'
import { fetchSlipFile, SLIP_FILE_KINDS, type SlipFileKind } from '@/lib/slips'

const NO_STORE = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "sandbox; default-src 'none'",
}

/** A slip image of one order (learner's slip, their extra slip, or our refund slip), for admins only. */
export const GET = async (request: Request, context: { params: Promise<{ id: string; kind: string }> }) => {
  const payload = await getPayload({ config: configPromise })
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return Response.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE })
  if (!hasRole(user, 'admin')) return Response.json({ error: 'Admin access required' }, { status: 403, headers: NO_STORE })
  const { id, kind } = await context.params
  if (!isValidOrderId(id) || !(SLIP_FILE_KINDS as readonly string[]).includes(kind)) return Response.json({ error: 'Not found' }, { status: 404, headers: NO_STORE })
  const r = await fetchSlipFile(process.env as Record<string, string | undefined>, id, kind as SlipFileKind)
  if (r.ok === false) return Response.json({ error: 'Not available' }, { status: r.status, headers: NO_STORE })
  const headers: Record<string, string> = { 'Content-Type': r.type, ...NO_STORE }
  if (isHeicMime(r.type)) headers['Content-Disposition'] = `attachment; filename="${id}-${kind}.heic"`
  return new Response(r.bytes, { status: 200, headers })
}
