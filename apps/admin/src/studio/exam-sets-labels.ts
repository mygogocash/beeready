/**
 * Client-safe constants, types, and display helpers for exam sets (split out of exam-sets.ts so
 * Client Components never pull in worker-admin / server fetch helpers).
 */
import { KRU_CATALOG, type KruSetInfo } from '@beeready/shared'

export const PERIODS = ['7', '30', '90', 'all'] as const
export type Period = (typeof PERIODS)[number]
export const periodOf = (v: string): Period => ((PERIODS as readonly string[]).includes(v) ? (v as Period) : '30')
export const periodLabel = (p: Period) => (p === 'all' ? 'ทั้งหมด' : `${p} วัน`)

export const SET_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/i
export const isValidSetId = (id: string): boolean => SET_ID_RE.test(id)

export const PART_TITLE: Record<string, string> = Object.fromEntries(KRU_CATALOG.parts.map((p) => [p.id, p.title]))
export const SUBJECTS = KRU_CATALOG.parts.flatMap((p) => p.subjects.map((s) => ({ id: s.id, partId: p.id, title: s.shortTitle ?? s.title, topics: s.topics })))
export const SUBJECT_TITLE: Record<string, string> = Object.fromEntries(SUBJECTS.map((s) => [s.id, s.title]))
const SET_INFO: Record<string, KruSetInfo> = Object.fromEntries(KRU_CATALOG.sets.map((s) => [s.id, s]))
export const setInfo = (setId: string): KruSetInfo | undefined => SET_INFO[setId]
export const KIND_TH: Record<string, string> = { full: 'ชุดเต็ม', subject: 'รายวิชา', lesson: 'รายบท' }
export const LESSON_TITLE: Record<string, string> = Object.fromEntries(KRU_CATALOG.lessons.map((l) => [l.id, l.title]))

export type LiveSet = { id: string; partId: string; kind: string; subjectId?: string; lessonId?: string; number: number; title: string; questionCount: number }

/** "ภาค ก. - ชุดเต็ม (ชุดที่ 1)" / "ภาค ก. - คิดวิเคราะห์ (ชุดที่ 1)". */
export function setName(setId: string, fallback: string): string {
  const s = setInfo(setId)
  if (!s) return fallback
  const what = s.kind === 'full' ? 'ชุดเต็ม' : SUBJECT_TITLE[s.subjectId ?? ''] ?? s.title
  return `${PART_TITLE[s.partId] ?? s.partId} - ${what} (ชุดที่ ${s.number})`
}

/** setName for a set the bundled catalog does not know (the live R2 sets). */
export function liveSetName(s: Pick<LiveSet, 'partId' | 'kind' | 'subjectId' | 'lessonId' | 'number'>): string {
  const what = s.kind === 'full' ? 'ชุดเต็ม' : s.kind === 'lesson' ? LESSON_TITLE[s.lessonId ?? ''] ?? 'รายบท' : SUBJECT_TITLE[s.subjectId ?? ''] ?? s.kind
  return `${PART_TITLE[s.partId] ?? s.partId} - ${what} (ชุดที่ ${s.number})`
}
