/**
 * Server-side helpers of the BeeReady studio (the Loopo admin UI).
 *
 * The studio is only a UI: Payload stays the database and the rules. Every read and write here
 * goes through Payload's Local API with the signed-in user and `overrideAccess: false`, so the
 * collection access, field access and hooks (roles, the draft > review > publish moves, the media
 * checks) apply exactly as they do to the REST API.
 */
import config from '@payload-config'
import { headers } from 'next/headers.js'
import { redirect } from 'next/navigation.js'
import { getPayload, type Payload } from 'payload'
import { cache } from 'react'

import { type Role, roleOf } from '@/access'
import type { User } from '@/payload-types'

export type Staff = { payload: Payload; user: User; role: Role }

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

/** Options for every Local API call made for a staff member: their access, never the override. */
export const as = (staff: Staff) => ({ user: staff.user, overrideAccess: false as const })

/** A server action's answer (one shape: this package compiles without strictNullChecks). */
export type ActionResult<T = undefined> = { ok: boolean; data?: T; error?: string }

const INTERNAL_ERROR_RE = /SQLITE|D1_ERROR|no such (?:table|column)|UNIQUE constraint|FOREIGN KEY constraint|NOT NULL constraint|CHECK constraint|syntax error/i

/** The message to show for a refused or failed write without leaking internal SQLite/runtime errors. */
export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as {
      name?: string
      message?: string
      status?: number
      isPublic?: boolean
      data?: { errors?: { message?: string; path?: string }[] }
    }
    const isRuntimeError =
      e.name === 'TypeError' ||
      e.name === 'ReferenceError' ||
      e.name === 'RangeError' ||
      e.name === 'SyntaxError'
    if (isRuntimeError || (typeof e.status === 'number' && e.status >= 500) || e.isPublic === false) {
      return 'มีบางอย่างผิดพลาด ลองอีกครั้ง'
    }
    const details = e.data?.errors
      ?.map((x) => (x.path ? `${x.path}: ${x.message}` : x.message))
      .filter((msg): msg is string => Boolean(msg) && !INTERNAL_ERROR_RE.test(msg))
    if (details?.length) return details.join(' · ')
    if (e.message && !INTERNAL_ERROR_RE.test(e.message)) return e.message
  }
  return 'มีบางอย่างผิดพลาด ลองอีกครั้ง'
}

/** Runs a write for the signed-in staff member and turns any refusal into a message. */
export async function act<T>(fn: (staff: Staff) => Promise<T>, ...roles: Role[]): Promise<ActionResult<T>> {
  const staff = await currentStaff()
  if (!staff) return { ok: false, error: 'หมดเวลาเข้าระบบแล้ว เข้าสู่ระบบอีกครั้ง' }
  if (roles.length && !roles.includes(staff.role)) return { ok: false, error: `เฉพาะ${roles.map((r) => ({ admin: 'แอดมิน', editor: 'ผู้เขียน', reviewer: 'ผู้ตรวจ' })[r] ?? r).join(' หรือ ')}ทำได้` }
  try {
    return { ok: true, data: await fn(staff) }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}
