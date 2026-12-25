/** Shared labels and rules of the questions screens (mirrors the Questions collection's hook). */
import type { Role } from '@/access'

export type Status = 'draft' | 'in-review' | 'published'
export const STATUSES: Status[] = ['draft', 'in-review', 'published']
export const STATUS_LABEL: Record<Status, string> = { draft: 'ฉบับร่าง', 'in-review': 'รอตรวจ', published: 'เผยแพร่แล้ว' }
export const STATUS_TONE = { draft: 'neutral', 'in-review': 'warning', published: 'positive' } as const
export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const

export type Move = { to: Status; label: string; roles: Role[]; tone: 'accent' | 'secondary' | 'danger' }

/** The status moves, as buttons. The server checks them again (roles, own questions, explanation, one correct choice). */
export const MOVES: Record<Status, Move[]> = {
  draft: [{ to: 'in-review', label: 'ส่งตรวจ', roles: ['admin', 'editor'], tone: 'accent' }],
  'in-review': [
    { to: 'published', label: 'อนุมัติและเผยแพร่', roles: ['admin', 'reviewer'], tone: 'accent' },
    { to: 'draft', label: 'ส่งกลับไปแก้', roles: ['admin', 'reviewer'], tone: 'secondary' },
  ],
  published: [{ to: 'draft', label: 'เลิกเผยแพร่', roles: ['admin'], tone: 'danger' }],
}

/** Who may edit the content of a question in this status (field access on the collection). */
export const canEditContent = (role: Role, status: Status) => (role === 'admin' || role === 'editor') && status === 'draft'

export const idOf = (value: unknown): number | string | null =>
  value && typeof value === 'object' ? ((value as { id?: number | string }).id ?? null) : ((value as number | string | null) ?? null)

export const titleOf = (value: unknown): string =>
  value && typeof value === 'object' ? String((value as { title?: string; shortTitle?: string }).shortTitle ?? (value as { title?: string }).title ?? '') : ''

const BANGKOK_DATE_TIME = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Bangkok',
})

/** dd/mm/yyyy · hh:mm in Bangkok time (the admin's one date format). */
export const formatDate = (iso?: string | number | null) => {
  if (iso === undefined || iso === null || iso === '') return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const parts = BANGKOK_DATE_TIME.formatToParts(d)
  const v = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${v('day')}/${v('month')}/${v('year')} · ${v('hour')}:${v('minute')}`
}
/** dd/mm/yyyy in Bangkok time. */
export const formatDay = (iso?: string | number | null) => formatDate(iso).split(' · ')[0] ?? ''
/** วันนี้ · hh:mm / เมื่อวาน · hh:mm, else the full date (lists of recent activity). */
export const formatRecent = (ms?: number | null, now = Date.now()) => {
  if (!ms) return '–'
  const full = formatDate(ms)
  const day = (t: number) => formatDay(t)
  if (day(ms) === day(now)) return `วันนี้ · ${full.split(' · ')[1]}`
  if (day(ms) === day(now - 86_400_000)) return `เมื่อวาน · ${full.split(' · ')[1]}`
  return full
}
/** Money as 1,290.00 THB. */
export const formatTHB = (n: number) => `${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} THB`
