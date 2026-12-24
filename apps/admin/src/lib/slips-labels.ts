import { SLIP_MAX_BYTES } from '@beeready/shared'

export { SLIP_MAX_BYTES }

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

/** Baht the slip is off by: negative = paid less, positive = paid more. */
export const slipGap = (r: Pick<SlipRow, 'amount' | 'slipAmount'>) =>
  r.slipAmount == null ? 0 : Math.round((r.slipAmount - r.amount) * 100) / 100

export const SLIP_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic'] as const
export const SLIP_FILE_TYPES = new Set<string>(SLIP_TYPES)
export const SLIP_FILE_KINDS = ['slip', 'extra', 'refund'] as const
export type SlipFileKind = (typeof SLIP_FILE_KINDS)[number]
