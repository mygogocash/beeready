/**
 * The slip queue (L, 2026-12-21): five tabs, one order's case, and the team's actions when the
 * amount does not match. Talks to the Worker's /api/admin/slips routes (admin-slips.ts).
 */
import { isValidOrderId } from './promptpay-queue'
import { readBoundedSlipImage } from './slip-bytes'
import {
  RESOLVE_ACTIONS,
  SLIP_FILE_KINDS,
  SLIP_FILE_TYPES,
  SLIP_MAX_BYTES,
  SLIP_PERIODS,
  SLIP_REASON_TH,
  SLIP_TABS,
  SLIP_TYPES,
  isSlipTab,
  slipGap,
  type ResolveAction,
  type SlipDetail,
  type SlipFileKind,
  type SlipNote,
  type SlipQueue,
  type SlipRow,
  type SlipTab,
} from './slips-labels'
import { resolveScopedToken, resolveWorkerFetcher, sanitizeAdminOperator, workerAdminUrl, type WorkerEnvLike } from './worker-admin'

export {
  RESOLVE_ACTIONS,
  SLIP_FILE_KINDS,
  SLIP_FILE_TYPES,
  SLIP_MAX_BYTES,
  SLIP_PERIODS,
  SLIP_REASON_TH,
  SLIP_TABS,
  SLIP_TYPES,
  isSlipTab,
  slipGap,
  type ResolveAction,
  type SlipDetail,
  type SlipFileKind,
  type SlipNote,
  type SlipQueue,
  type SlipRow,
  type SlipTab,
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const numOrNull = (v: unknown) => v === null || num(v)
const strOrNull = (v: unknown) => v === null || typeof v === 'string'

export function isSlipRow(v: unknown): v is SlipRow {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  return (
    typeof o.id === 'string' &&
    isValidOrderId(o.id) &&
    typeof o.userId === 'string' &&
    strOrNull(o.username) &&
    strOrNull(o.email) &&
    typeof o.plan === 'string' &&
    num(o.amount) &&
    typeof o.status === 'string' &&
    strOrNull(o.reason) &&
    numOrNull(o.slipAmount) &&
    typeof o.hasSlip === 'boolean' &&
    typeof o.hasExtra === 'boolean' &&
    typeof o.hasRefund === 'boolean' &&
    numOrNull(o.extraThb) &&
    numOrNull(o.refundThb) &&
    num(o.createdAt) &&
    numOrNull(o.checkedAt) &&
    numOrNull(o.paidAt) &&
    strOrNull(o.decidedBy) &&
    numOrNull(o.decidedAt) &&
    strOrNull(o.transRef)
  )
}

export function isSlipQueue(v: unknown): v is SlipQueue {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  const c = o.counts as Record<string, unknown> | undefined
  const m = o.month as Record<string, unknown> | undefined
  return (
    typeof o.tab === 'string' &&
    isSlipTab(o.tab) &&
    numOrNull(o.days) &&
    !!c &&
    SLIP_TABS.every((t) => num(c[t])) &&
    !!m &&
    ['total', 'orders', 'auto', 'team', 'closed'].every((k) => num(m[k])) &&
    numOrNull(o.oldestWaitingAt) &&
    Array.isArray(o.rows) &&
    o.rows.every(isSlipRow)
  )
}

export function isSlipDetail(v: unknown): v is SlipDetail {
  if (!isSlipRow(v)) return false
  const notes = (v as { notes?: unknown }).notes
  return (
    Array.isArray(notes) &&
    notes.every((n) => n && typeof n === 'object' && typeof (n as SlipNote).id === 'string' && typeof (n as SlipNote).body === 'string' && typeof (n as SlipNote).author === 'string' && num((n as SlipNote).created_at))
  )
}

const tokenOf = (env: WorkerEnvLike) => resolveScopedToken(env, 'slips') ?? null

/** Sends one of the team's actions with its slip image (multipart) to the Worker. */
export async function resolveSlipOrder(
  env: WorkerEnvLike,
  id: string,
  action: ResolveAction,
  author: string,
  file: File | null,
  fetcher: typeof fetch = fetch,
  operator?: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!isValidOrderId(id)) return { ok: false, message: 'รหัสคำสั่งซื้อไม่ถูกต้อง' }
  if (!(RESOLVE_ACTIONS as readonly string[]).includes(action)) return { ok: false, message: 'ไม่รู้จักคำสั่งนี้' }
  if (file && file.size > SLIP_MAX_BYTES) return { ok: false, message: 'รูปใหญ่เกิน 2 MB' }
  const token = tokenOf(env)
  const url = workerAdminUrl(env, `slips/${id}/resolve`)
  if (!token || !url) return { ok: false, message: 'ยังไม่ได้เชื่อมแอดมินกับแอป' }
  const form = new FormData()
  form.set('action', action)
  form.set('author', author)
  if (file) form.set('file', file)
  const op = sanitizeAdminOperator(operator)
  const dispatch = resolveWorkerFetcher(env, fetcher)
  try {
    const res = await dispatch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        ...(op ? { 'X-Admin-Operator': op } : {}),
      },
      body: form,
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    })
    if (res.ok) return { ok: true }
    if (res.status === 409) return { ok: false, message: 'รายการนี้เปลี่ยนไปแล้ว โหลดหน้าใหม่' }
    if (res.status === 413) return { ok: false, message: 'รูปใหญ่เกิน 2 MB' }
    if (res.status === 415) return { ok: false, message: 'แนบได้เฉพาะรูป JPG PNG WEBP หรือ HEIC' }
    if (res.status === 400) return { ok: false, message: 'แนบสลิปก่อน' }
    return { ok: false, message: `แอปตอบกลับ ${res.status}` }
  } catch {
    return { ok: false, message: 'ติดต่อแอปไม่ได้' }
  }
}

/** One stored slip image (the learner's, their extra slip, or our refund slip). */
export async function fetchSlipFile(
  env: WorkerEnvLike,
  id: string,
  kind: SlipFileKind,
  fetcher: typeof fetch = fetch,
  operator?: string,
): Promise<{ ok: true; bytes: ArrayBuffer; type: string } | { ok: false; status: number }> {
  if (!isValidOrderId(id) || !(SLIP_FILE_KINDS as readonly string[]).includes(kind)) return { ok: false, status: 400 }
  const token = tokenOf(env)
  const url = workerAdminUrl(env, `slips/${id}/file/${kind}`)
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
    if (!SLIP_FILE_TYPES.has(headerType) && headerType !== 'image/heif') {
      await res.body?.cancel().catch(() => {})
      return { ok: false, status: 502 }
    }
    const read = await readBoundedSlipImage(res, SLIP_MAX_BYTES, SLIP_FILE_TYPES)
    if (read.ok === false) return { ok: false, status: read.reason === 'too_large' ? 413 : 502 }
    return { ok: true, bytes: read.bytes, type: read.contentType }
  } catch {
    return { ok: false, status: 502 }
  }
}
