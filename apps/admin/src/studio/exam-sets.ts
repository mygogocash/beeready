/**
 * The exam-set table (admin ข้อสอบ, L 2026-12-21): the published practice sets with their catalog
 * place (ภาค, kind, subject), and the numbers from the app (people who finished, reports).
 */
import { workerAdmin, type WorkerAdminResult } from '@/lib/worker-admin'
import { isValidSetId, type LiveSet, type Period } from './exam-sets-labels'

export {
  KIND_TH,
  LESSON_TITLE,
  PART_TITLE,
  PERIODS,
  SET_ID_RE,
  SUBJECTS,
  SUBJECT_TITLE,
  isValidSetId,
  liveSetName,
  periodLabel,
  periodOf,
  setInfo,
  setName,
  type LiveSet,
  type Period,
} from './exam-sets-labels'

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

export async function loadLiveSet(setId: string): Promise<WorkerAdminResult<LiveSetContent>> {
  if (!isValidSetId(setId)) return { state: 'error', message: 'รหัสชุดข้อสอบไม่ถูกต้อง' }
  return workerAdmin<LiveSetContent>(process.env as Record<string, string | undefined>, `bank/sets/${encodeURIComponent(setId)}`, isLiveSetContent, { timeoutMs: 10_000 })
}
