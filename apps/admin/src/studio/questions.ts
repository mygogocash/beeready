/** Shared labels and rules of the questions screens (mirrors the Questions collection's hook). */
import type { Role } from '@/access'

export type Status = 'draft' | 'in-review' | 'published'
export const STATUSES: Status[] = ['draft', 'in-review', 'published']
export const STATUS_LABEL: Record<Status, string> = { draft: 'Draft', 'in-review': 'In review', published: 'Published' }
export const STATUS_TONE = { draft: 'neutral', 'in-review': 'warning', published: 'positive' } as const
export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const

export type Move = { to: Status; label: string; roles: Role[]; tone: 'accent' | 'secondary' | 'danger' }

/** The status moves, as buttons. The server checks them again (roles, own questions, explanation, one correct choice). */
export const MOVES: Record<Status, Move[]> = {
  draft: [{ to: 'in-review', label: 'Send for review', roles: ['admin', 'editor'], tone: 'accent' }],
  'in-review': [
    { to: 'published', label: 'Approve and publish', roles: ['admin', 'reviewer'], tone: 'accent' },
    { to: 'draft', label: 'Send back to draft', roles: ['admin', 'reviewer'], tone: 'secondary' },
  ],
  published: [{ to: 'draft', label: 'Unpublish', roles: ['admin'], tone: 'danger' }],
}

/** Who may edit the content of a question in this status (field access on the collection). */
export const canEditContent = (role: Role, status: Status) => (role === 'admin' || role === 'editor') && status === 'draft'

export const idOf = (value: unknown): number | string | null =>
  value && typeof value === 'object' ? ((value as { id?: number | string }).id ?? null) : ((value as number | string | null) ?? null)

export const titleOf = (value: unknown): string =>
  value && typeof value === 'object' ? String((value as { title?: string; shortTitle?: string }).shortTitle ?? (value as { title?: string }).title ?? '') : ''

export const formatDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) : ''
