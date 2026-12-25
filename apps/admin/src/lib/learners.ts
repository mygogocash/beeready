/** The admin learner page's data, as the app Worker's /api/admin/learners routes send it. */
export type LearnerState = 'paid' | 'trial' | 'expired'

export type LearnerRow = {
  id: string
  username: string | null
  email: string | null
  /** Typed at checkout by an account without an e-mail (receipt, refunds); not verified. */
  payEmail?: string | null
  providers: string[]
  avatar: string | null
  state: LearnerState
  plan: string | null
  until: number
  createdAt: number
  lastSeen: number | null
  devices: number
}

export type LearnerList = {
  counts: { all: number; paid: number; trial: number; expired: number }
  rows: LearnerRow[]
  page: number
  pages: number
  total: number
  maxDevices: number
}

export type LearnerPass = { id: string; receiptNo: string | null; plan: string; amount: number; createdAt: number; startsAt: number; expiresAt: number; refunded: boolean; hasSlip?: boolean; /** What Stripe says was used ('card', 'promptpay'); null when it was not recorded. */ method?: string | null }
export type LearnerOrder = { id: string; plan: string; amount: number; status: string; reason: string | null; slipAmount: number | null; hasSlip: boolean; createdAt: number; paidAt: number | null; checkedAt: number | null }
export type LearnerDevice = { device: string; city: string | null; firstAt: number; lastAt: number | null; active: boolean; endedBy: string | null }
export type LearnerNote = { id: string; author: string; body: string; created_at: number }
export type LearnerGrant = { id: string; days: number; reason: string; message: string | null; author: string; created_at: number; until: number }
export type LearnerLearning = { at: number | null; kind: string; refId: string; title: string | null; pct: number; correct: number; total: number }

export type LearnerDetail = {
  id: string
  username: string | null
  email: string | null
  /** Typed at checkout by an account without an e-mail (receipt, refunds); not verified. */
  payEmail?: string | null
  createdAt: number
  providers: string[]
  password: { set: boolean; changedAt: number } | null
  profile: { birthday: string | null; majorId: string | null; avatar: { id?: string; color?: string } | null } | null
  access: { state: LearnerState; until: number; trialEnd: number; bought: number | null }
  passes: LearnerPass[]
  orders: LearnerOrder[]
  promo: { kind: string; ref: string | null; claimed_at: number; expires_at: number } | null
  devices: LearnerDevice[]
  maxDevices: number
  notes: LearnerNote[]
  grants: LearnerGrant[]
  learning: LearnerLearning[]
}

const obj = (b: unknown): b is Record<string, unknown> => !!b && typeof b === 'object'

export function isLearnerList(b: unknown): b is LearnerList {
  return obj(b) && obj(b.counts) && Array.isArray(b.rows) && typeof b.page === 'number' && typeof b.pages === 'number'
}

export function isLearnerDetail(b: unknown): b is LearnerDetail {
  return obj(b) && typeof b.id === 'string' && obj(b.access) && Array.isArray(b.passes) && Array.isArray(b.devices) && Array.isArray(b.notes) && Array.isArray(b.grants) && Array.isArray(b.learning)
}

export const isOk = (b: unknown): b is { ok: boolean } => obj(b) && typeof b.ok === 'boolean'

/** Learner ids are Better Auth ids: letters and digits. */
export const isLearnerId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(id)

export const PROVIDER_TH: Record<string, string> = { email: 'อีเมล', google: 'Google', line: 'LINE', apple: 'Apple', phone: 'เบอร์โทร' }
export const STATE_TH: Record<LearnerState, string> = { paid: 'จ่ายแล้ว', trial: 'ทดลองฟรี', expired: 'หมดอายุ' }
