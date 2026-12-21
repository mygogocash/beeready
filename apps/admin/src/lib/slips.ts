/**
 * The slip queue (L, 2026-12-21): five tabs, one order's case, and the team's actions when the
 * amount does not match. Talks to the Worker's /api/admin/slips routes (admin-slips.ts).
 */
import { isValidOrderId } from './promptpay-queue'
import { workerAdminUrl } from './worker-admin'

export const SLIP_TABS = ['review', 'mismatch', 'auto', 'team', 'closed'] as const
export type SlipTab = (typeof SLIP_TABS)[number]
export const isSlipTab = (v: string): v is SlipTab => (SLIP_TABS as readonly string[]).includes(v)
export const SLIP_PERIODS = ['7', '30', '90', 'all'] as const

export const RESOLVE_ACTIONS = ['topup', 'refund', 'grant', 'refund_excess'] as const
export type ResolveAction = (typeof RESOLVE_ACTIONS)[number]

/** Why the slip check sent the order to the team, or why it closed. */
export const SLIP_REASON_TH: Record<string, string> = {
  unreadable: 'ระบบตรวจขัดข้อง',
  amount: 'ยอดไม่ตรง',
  receiver: 'โอนไปบัญชีอื่น',
  too_old: 'สลิปเก่ากว่าคำสั่งซื้อ',
  duplicate: 'สลิปถูกใช้แล้ว',
  not_slip: 'ไม่ใช่รูปสลิป',
  incomplete: 'ชำระไม่สำเร็จ',
  refunded: 'คืนเงินแล้ว',
}

export type SlipRow = {
  id: string
  userId: string
  username: string | null
  email: string | null
  plan: string
  amount: number
  status: 'open' | 'review' | 'paid' | 'rejected'
  reason: string | null
  slipAmount: number | null
  hasSlip: boolean
  hasExtra: boolean
  hasRefund: boolean
  extraThb: number | null
  refundThb: number | null
  createdAt: number
  checkedAt: number | null
  paidAt: number | null
  decidedBy: string | null
  decidedAt: number | null
  transRef: string | null
}
export type SlipQueue = {
  tab: SlipTab
  days: number | null
  counts: Record<SlipTab, number>
  month: { total: number; orders: number; auto: number; team: number; closed: number }
  oldestWaitingAt: number | null
  rows: SlipRow[]
}
export type SlipNote = { id: string; author: string; body: string; created_at: number }
export type SlipDetail = SlipRow & { notes: SlipNote[] }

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

/** Baht the slip is off by: negative = paid less, positive = paid more. */
export const slipGap = (r: Pick<SlipRow, 'amount' | 'slipAmount'>) => (r.slipAmount == null ? 0 : Math.round((r.slipAmount - r.amount) * 100) / 100)

const SLIP_FILE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic'])
export const SLIP_FILE_KINDS = ['slip', 'extra', 'refund'] as const
export type SlipFileKind = (typeof SLIP_FILE_KINDS)[number]

const tokenOf = (env: Record<string, string | undefined>) => env.SETTINGS_WRITE_TOKEN?.trim() || null

/** Sends one of the team's actions with its slip image (multipart) to the Worker. */
export async function resolveSlipOrder(
  env: Record<string, string | undefined>,
  id: string,
  action: ResolveAction,
  author: string,
  file: File | null,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const token = tokenOf(env)
  const url = workerAdminUrl(env, `slips/${id}/resolve`)
  if (!token || !url) return { ok: false, message: 'ยังไม่ได้เชื่อมแอดมินกับแอป' }
  const form = new FormData()
  form.set('action', action)
  form.set('author', author)
  if (file) form.set('file', file)
  try {
    const res = await fetcher(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form, redirect: 'manual', signal: AbortSignal.timeout(15_000) })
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
  env: Record<string, string | undefined>,
  id: string,
  kind: SlipFileKind,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: true; bytes: ArrayBuffer; type: string } | { ok: false; status: number }> {
  const token = tokenOf(env)
  const url = workerAdminUrl(env, `slips/${id}/file/${kind}`)
  if (!token || !url) return { ok: false, status: 503 }
  try {
    const res = await fetcher(url, { headers: { authorization: `Bearer ${token}` }, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return { ok: false, status: res.status === 404 ? 404 : 502 }
    const type = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
    if (!SLIP_FILE_TYPES.has(type)) return { ok: false, status: 502 }
    return { ok: true, bytes: await res.arrayBuffer(), type }
  } catch {
    return { ok: false, status: 502 }
  }
}
