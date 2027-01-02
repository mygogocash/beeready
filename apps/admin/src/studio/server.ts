/**
 * Server-side helpers of the BeeReady studio (the Loopo admin UI).
 *
 * The studio is only a UI: Payload stays the database and the rules. Every read and write here
 * goes through Payload's Local API with the signed-in user and `overrideAccess: false`, so the
 * collection access, field access and hooks (roles, the draft > review > publish moves, the media
 * checks) apply exactly as they do to the REST API.
 */
import config from '@payload-config'
import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import { headers } from 'next/headers.js'
import { redirect } from 'next/navigation.js'
import { APIError, getPayload, type Payload } from 'payload'
import { cache } from 'react'

import { type Role, roleOf } from '@/access'
import type { User } from '@/payload-types'

export type Staff = { payload: Payload; user: User; role: Role }

export type QuestionStatusCounts = {
  draft: number
  'in-review': number
  published: number
  myDrafts: number
}

/** Explicit error type for safe messages meant to be shown directly in the studio UI. */
export class UserFacingError extends Error {
  readonly isPublic = true
  constructor(message: string) {
    super(message)
    this.name = 'UserFacingError'
  }
}

export async function getPayloadClient() {
  return getPayload({ config })
}

/** The signed-in staff member, or null (not signed in, or a user with no known role). */
export const currentStaff = cache(async (): Promise<Staff | null> => {
  const payload = await getPayloadClient()
  const { user } = await payload.auth({ headers: await headers() })
  const role = roleOf(user)
  if (!user || !role) return null
  return { payload, user: user as User, role }
})

/** For pages: the signed-in staff member, or a redirect to the sign-in page. */
export async function requireStaff(...roles: Role[]): Promise<Staff> {
  const staff = await currentStaff()
  if (!staff) redirect('/sign-in')
  if (roles.length && !roles.includes(staff.role)) redirect('/')
  return staff
}

/** Shared per-request GROUP BY status count query across the shell layout and overview page. */
export const getQuestionStatusCounts = cache(async (): Promise<QuestionStatusCounts> => {
  const staff = await requireStaff()
  const drizzle = (staff.payload.db as unknown as { drizzle: { all: (query: unknown) => Promise<Record<string, unknown>[]> } }).drizzle
  const rows = await drizzle.all(
    sql`SELECT \`status\`,
               COUNT(*) AS \`count\`,
               SUM(CASE WHEN \`created_by_id\` = ${staff.user.id} THEN 1 ELSE 0 END) AS \`mine\`
        FROM \`questions\`
        GROUP BY \`status\``,
  )
  const counts: QuestionStatusCounts = { draft: 0, 'in-review': 0, published: 0, myDrafts: 0 }
  for (const row of rows) {
    const status = String(row.status ?? '')
    const n = Number(row.count) || 0
    if (status === 'draft') {
      counts.draft = n
      counts.myDrafts = Number(row.mine) || 0
    } else if (status === 'in-review') {
      counts['in-review'] = n
    } else if (status === 'published') {
      counts.published = n
    }
  }
  return counts
})

/** Options for every Local API call made for a staff member: their access, never the override. */
export const as = (staff: Staff) => ({ user: staff.user, overrideAccess: false as const })

/** A server action's answer (one shape: this package compiles without strictNullChecks). */
export type ActionResult<T = undefined> = { ok: boolean; data?: T; error?: string }

const GENERIC_ERROR = 'มีบางอย่างผิดพลาด ลองอีกครั้ง'
const INTERNAL_ERROR_RE = /SQLITE|D1_ERROR|no such (?:table|column)|UNIQUE constraint|FOREIGN KEY constraint|NOT NULL constraint|CHECK constraint|syntax error/i

const SAFE_ERROR_MESSAGES = new Set<string>([
  // worker-admin / slips / promptpay-queue (unowned action & lib callers)
  'เลขคำสั่งซื้อไม่ถูกต้อง',
  'ยังไม่ได้เชื่อมแอดมินกับแอป',
  'ที่อยู่ของแอปไม่ถูกต้อง',
  'แอปส่งข้อมูลที่ไม่คาดไว้',
  'ติดต่อแอปไม่ได้',
  'ไม่รู้จักคำสั่งนี้',
  'เลือกเหตุผลที่ไม่ผ่าน',
  'แนบสลิปก่อน',
  'รูปใหญ่เกิน 2 MB',
  'รหัสผู้เรียนไม่ถูกต้อง',
  'พิมพ์บันทึกก่อน',
  'รายการนี้เปลี่ยนไปแล้ว โหลดหน้าใหม่',
  'แนบได้เฉพาะรูป JPG PNG WEBP หรือ HEIC',
  'Invalid order ID.',
  'Unknown decision action.',
  'Unknown rejection reason.',
  'The PromptPay queue URL is invalid (must be HTTPS ending in /admin/kru-settings or /admin/reports).',
  'This slip was already used on another order (duplicate).',
  'This order is no longer waiting for review. Reload the page.',
  'The app could not be reached.',
  'The app sent an unexpected answer.',
  // staff.ts (unowned action caller)
  'เลือกบทบาท',
  'ใช้รหัสผ่านอย่างน้อย 12 ตัวอักษร',
  'This account has changed. Reload the page and try again.',
  'ไม่รู้จักบทบาทนี้',
  'เปลี่ยนบทบาทของตัวเองไม่ได้',
  'ลบบัญชีของตัวเองจากที่นี่ไม่ได้',
  'Your account has changed. Sign in again.',
  'รหัสผ่านใหม่ต้องมีอย่างน้อย 12 ตัวอักษร',
  'ใส่รหัสผ่านผิดหลายครั้ง บัญชีถูกล็อกชั่วคราว ลองใหม่ภายหลัง',
  'รหัสผ่านปัจจุบันไม่ถูกต้อง',
])

const SAFE_ERROR_PATTERNS = [/^แอปตอบกลับ \d{3}$/, /^The app answered \d{3}\.$/]
const isSafeMessage = (msg: string) => SAFE_ERROR_MESSAGES.has(msg) || SAFE_ERROR_PATTERNS.some((re) => re.test(msg))

function isPublicError(error: unknown): boolean {
  if (error instanceof UserFacingError) return true
  if (!error || typeof error !== 'object') return false
  const e = error as { name?: string; message?: string; status?: number; isPublic?: boolean }
  if (typeof e.status === 'number' && e.status >= 500) return false
  if (e.isPublic === false) return false
  if (e.name === 'UserFacingError') return true
  if (error instanceof APIError && error.isPublic === true) return true
  if (e.isPublic === true || e.name === 'ValidationError') return true
  if (typeof e.message === 'string' && isSafeMessage(e.message)) return true
  return false
}

/** Allowlisted message for a refused or failed write without leaking internal SQLite/runtime errors. */
export function errorMessage(error: unknown): string {
  if (error instanceof UserFacingError) return error.message || GENERIC_ERROR
  if (error && typeof error === 'object') {
    const e = error as {
      name?: string
      message?: string
      status?: number
      isPublic?: boolean
      data?: { errors?: { message?: string; path?: string }[] }
    }
    if ((typeof e.status === 'number' && e.status >= 500) || e.isPublic === false) {
      return GENERIC_ERROR
    }
    if (e.name === 'UserFacingError' && e.message && !INTERNAL_ERROR_RE.test(e.message)) {
      return e.message
    }
    const isAllowlistedPublic =
      (error instanceof APIError && error.isPublic === true) ||
      e.isPublic === true ||
      e.name === 'ValidationError'
    if (isAllowlistedPublic) {
      const details = e.data?.errors
        ?.map((x) => (x.path ? `${x.path}: ${x.message}` : x.message))
        .filter((msg): msg is string => Boolean(msg && !INTERNAL_ERROR_RE.test(msg)))
      if (details?.length) return details.join(' · ')
      if (e.message && !INTERNAL_ERROR_RE.test(e.message)) return e.message
      return GENERIC_ERROR
    }
    if (typeof e.message === 'string' && isSafeMessage(e.message)) return e.message
  }
  return GENERIC_ERROR
}

/** Runs a write for the signed-in staff member and turns any refusal into an allowlisted message. */
export async function act<T>(fn: (staff: Staff) => Promise<T>, ...roles: Role[]): Promise<ActionResult<T>> {
  const staff = await currentStaff()
  if (!staff) return { ok: false, error: 'หมดเวลาเข้าระบบแล้ว เข้าสู่ระบบอีกครั้ง' }
  if (roles.length && !roles.includes(staff.role)) return { ok: false, error: `เฉพาะ${roles.map((r) => ({ admin: 'แอดมิน', editor: 'ผู้เขียน', reviewer: 'ผู้ตรวจ' })[r] ?? r).join(' หรือ ')}ทำได้` }
  try {
    return { ok: true, data: await fn(staff) }
  } catch (error) {
    if (!isPublicError(error)) {
      const e = error && typeof error === 'object' ? (error as { status?: unknown; code?: unknown }) : null
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'Studio action failed',
          error: error instanceof Error ? error.name : typeof error,
          status: typeof e?.status === 'number' ? e.status : undefined,
          code: typeof e?.code === 'string' || typeof e?.code === 'number' ? e.code : undefined,
          role: staff.role,
        }),
      )
    }
    return { ok: false, error: errorMessage(error) }
  }
}
