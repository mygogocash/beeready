/**
 * Slips learners attached after a Stripe PromptPay payment, kept as a financial record (L, 2026-12-23).
 * Talks to the Worker's /api/admin/pass-slips routes (pass-slips.ts). Nothing here needs a decision.
 */
import { SLIP_MAX_BYTES } from '@beeready/shared'

import { readBoundedSlipImage } from './slip-bytes'
import { resolveScopedToken, resolveWorkerFetcher, sanitizeAdminOperator, workerAdminUrl, type WorkerEnvLike } from './worker-admin'

export type PassSlip = {
  id: string
  userId: string
  username: string | null
  email: string | null
  /** Typed at checkout by an account without an e-mail; not verified. */
  payEmail?: string | null
  receiptNo: string
  plan: string
  amount: number
  paidAt: number
  sentAt: number
  refunded: boolean
}
export type PassSlipList = { count: number; rows: PassSlip[] }

/** A Stripe PaymentIntent id, which is also the pass id. */
export const isPassSlipId = (id: string): boolean => /^pi_[A-Za-z0-9_]{1,80}$/.test(id)

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const strOrNull = (v: unknown) => v === null || typeof v === 'string'

export function isPassSlipList(v: unknown): v is PassSlipList {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  return (
    num(o.count) &&
    Array.isArray(o.rows) &&
    o.rows.every((r: Record<string, unknown> | null) =>
      !!r && typeof r.id === 'string' && isPassSlipId(r.id) && typeof r.userId === 'string' && strOrNull(r.username) && strOrNull(r.email) && (r.payEmail === undefined || strOrNull(r.payEmail)) &&
      typeof r.receiptNo === 'string' && typeof r.plan === 'string' && num(r.amount) && num(r.paidAt) && num(r.sentAt) && typeof r.refunded === 'boolean')
  )
}

const TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heic',
  'image/heic-sequence': 'heic',
  'image/heif-sequence': 'heic',
}
const ALLOWED_PASS_SLIP_TYPES = new Set(Object.keys(TYPES))

/** One stored slip image, with the file extension of its type. */
export async function fetchPassSlip(
  env: WorkerEnvLike,
  id: string,
  fetcher: typeof fetch = fetch,
  operator?: string,
): Promise<{ ok: true; bytes: ArrayBuffer; type: string; ext: string } | { ok: false; status: number }> {
  const token = resolveScopedToken(env, 'slips')
  const url = isPassSlipId(id) ? workerAdminUrl(env, `pass-slips/${id}/file`) : null
  if (!token || !url) return { ok: false, status: 503 }
  const op = sanitizeAdminOperator(operator)
  const dispatch = resolveWorkerFetcher(env, fetcher)
  try {
    const res = await dispatch(url, {
      headers: {
        authorization: `Bearer ${token}`,
        ...(op ? { 'X-Admin-Operator': op } : {}),
      },
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return { ok: false, status: res.status === 404 ? 404 : 502 }
    const headerType = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
    if (!TYPES[headerType]) {
      await res.body?.cancel().catch(() => {})
      return { ok: false, status: 502 }
    }
    const read = await readBoundedSlipImage(res, SLIP_MAX_BYTES, ALLOWED_PASS_SLIP_TYPES)
    if (read.ok === false) return { ok: false, status: read.reason === 'too_large' ? 413 : 502 }
    const ext = TYPES[read.contentType]
    if (!ext) return { ok: false, status: 502 }
    return { ok: true, bytes: read.bytes, type: read.contentType, ext }
  } catch {
    return { ok: false, status: 502 }
  }
}
