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

/**
 * The live bank from the app (R2 manifest + bundled catalog): every set learners can take now, the
 * question counts per subject and lesson, and reports per set for the chosen period.
 */
export type LiveSet = { id: string; partId: string; kind: string; subjectId?: string; lessonId?: string; number: number; title: string; questionCount: number }
export type LiveBank = {
  source: 'r2' | 'bundled'
  version: string | null
  updatedAt: string | null
  totalQuestions: number
  sets: LiveSet[]
  bySubject: Record<string, number>
  byTopic: Record<string, number>
  reported: Record<string, number>
  matches?: string[]
}
const isLiveSet = (s: unknown): s is LiveSet =>
  !!s && typeof s === 'object' && typeof (s as LiveSet).id === 'string' && typeof (s as LiveSet).partId === 'string' && typeof (s as LiveSet).questionCount === 'number'
export const isLiveBank = (b: unknown): b is LiveBank =>
  !!b &&
  typeof b === 'object' &&
  typeof (b as LiveBank).totalQuestions === 'number' &&
  Array.isArray((b as LiveBank).sets) &&
  (b as LiveBank).sets.every(isLiveSet) &&
  isCounts((b as LiveBank).bySubject) &&
  isCounts((b as LiveBank).byTopic) &&
  isCounts((b as LiveBank).reported)

export async function loadLiveBank(period: Period, q = '') {
  const query = new URLSearchParams({ days: period, ...(q ? { q } : {}) })
  return workerAdmin<LiveBank>(process.env as Record<string, string | undefined>, `bank?${query}`, isLiveBank, { timeoutMs: 20_000 })
}

export type LiveQuestion = {
  id: string
  subjectId: string
  topicId: string
  prompt: string
  passage?: string
  choices: string[]
  answerIndex: number
  explanation?: string
  steps?: string[]
  calc?: string[]
}
export type LiveSetContent = { info: LiveSet; source: 'r2' | 'bundled'; questions: LiveQuestion[] }
const isLiveSetContent = (b: unknown): b is LiveSetContent =>
  !!b && typeof b === 'object' && isLiveSet((b as LiveSetContent).info) && Array.isArray((b as LiveSetContent).questions)

export async function loadLiveSet(setId: string) {
  return workerAdmin<LiveSetContent>(process.env as Record<string, string | undefined>, `bank/sets/${encodeURIComponent(setId)}`, isLiveSetContent, { timeoutMs: 10_000 })
}

/** setName for a set the bundled catalog does not know (the live R2 sets). */
export const LESSON_TITLE: Record<string, string> = Object.fromEntries(KRU_CATALOG.lessons.map((l) => [l.id, l.title]))

export function liveSetName(s: Pick<LiveSet, 'partId' | 'kind' | 'subjectId' | 'lessonId' | 'number'>): string {
  const what = s.kind === 'full' ? 'ชุดเต็ม' : s.kind === 'lesson' ? LESSON_TITLE[s.lessonId ?? ''] ?? 'รายบท' : SUBJECT_TITLE[s.subjectId ?? ''] ?? s.kind
  return `${PART_TITLE[s.partId] ?? s.partId} - ${what} (ชุดที่ ${s.number})`
}
