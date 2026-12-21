/**
 * The exam-set table (admin ข้อสอบ, L 2026-12-21): the published practice sets with their catalog
 * place (ภาค, kind, subject), and the numbers from the app (people who finished, reports).
 */
import { KRU_CATALOG, type KruSetInfo } from '@beeready/shared'

import { workerAdmin } from '@/lib/worker-admin'

export const PERIODS = ['7', '30', '90', 'all'] as const
export type Period = (typeof PERIODS)[number]
export const periodOf = (v: string): Period => ((PERIODS as readonly string[]).includes(v) ? (v as Period) : '30')
export const periodLabel = (p: Period) => (p === 'all' ? 'ทั้งหมด' : `${p} วัน`)

export const PART_TITLE: Record<string, string> = Object.fromEntries(KRU_CATALOG.parts.map((p) => [p.id, p.title]))
export const SUBJECTS = KRU_CATALOG.parts.flatMap((p) => p.subjects.map((s) => ({ id: s.id, partId: p.id, title: s.shortTitle ?? s.title, topics: s.topics })))
export const SUBJECT_TITLE: Record<string, string> = Object.fromEntries(SUBJECTS.map((s) => [s.id, s.title]))
const SET_INFO: Record<string, KruSetInfo> = Object.fromEntries(KRU_CATALOG.sets.map((s) => [s.id, s]))
export const setInfo = (setId: string): KruSetInfo | undefined => SET_INFO[setId]
export const KIND_TH: Record<string, string> = { full: 'ชุดเต็ม', subject: 'รายวิชา', lesson: 'รายบท' }

/** "ภาค ก. - ชุดเต็ม (ชุดที่ 1)" / "ภาค ก. - คิดวิเคราะห์ (ชุดที่ 1)". */
export function setName(setId: string, fallback: string): string {
  const s = setInfo(setId)
  if (!s) return fallback
  const what = s.kind === 'full' ? 'ชุดเต็ม' : SUBJECT_TITLE[s.subjectId ?? ''] ?? s.title
  return `${PART_TITLE[s.partId] ?? s.partId} - ${what} (ชุดที่ ${s.number})`
}

export type SetStats = { runs: Record<string, number>; reports: Record<string, number> }
const isCounts = (v: unknown): v is Record<string, number> => !!v && typeof v === 'object' && Object.values(v).every((n) => typeof n === 'number')
export const isSetStats = (b: unknown): b is SetStats => !!b && typeof b === 'object' && isCounts((b as SetStats).runs) && isCounts((b as SetStats).reports)

export async function loadSetStats(period: Period) {
  return workerAdmin<SetStats>(process.env as Record<string, string | undefined>, `sets/stats?days=${period}`, isSetStats)
}

export type LessonStats = { reads: Record<string, number> }
export const isLessonStats = (b: unknown): b is LessonStats => !!b && typeof b === 'object' && isCounts((b as LessonStats).reads)

export async function loadLessonStats(period: Period) {
  return workerAdmin<LessonStats>(process.env as Record<string, string | undefined>, `lessons/stats?days=${period}`, isLessonStats)
}
