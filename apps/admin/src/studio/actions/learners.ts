'use server'
import { revalidatePath } from 'next/cache.js'
import { APIError } from 'payload'

import { isLearnerDetail, isLearnerId, isOk } from '@/lib/learners'
import { getAdminWorkerEnv, workerAdmin, type AdminTokenScope } from '@/lib/worker-admin'
import { act } from '@/studio/server'

const isGrant = (b: unknown): b is { ok: boolean; until: number; mailed: boolean } => isOk(b) && typeof (b as { until?: unknown }).until === 'number'
const userError = (msg: string) => new APIError(msg, 400, null, true)

async function call<T>(
  path: string,
  isValid: (b: unknown) => b is T,
  init?: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; scope?: AdminTokenScope; operator?: string },
): Promise<T> {
  const workerEnv = await getAdminWorkerEnv()
  const res = await workerAdmin(workerEnv, path, isValid, init)
  if (res.state === 'off') throw userError('ยังไม่ได้เชื่อมแอดมินกับแอป')
  if (res.state === 'error') throw userError(res.message)
  return res.data
}

const checkId = (id: string) => {
  if (!isLearnerId(id)) throw userError('รหัสผู้เรียนไม่ถูกต้อง')
}

/** One learner's whole record for the side panel (admins only). */
export async function loadLearner(id: string) {
  return act(async (staff) => {
    checkId(id)
    return call(`learners/${id}`, isLearnerDetail, { scope: 'read', operator: staff.user.email ?? undefined })
  }, 'admin')
}

export async function grantDays(input: { id: string; days: number; reason: string; message: string }) {
  const r = await act(async (staff) => {
    checkId(input.id)
    const days = Math.floor(Number(input.days))
    if (!Number.isFinite(days) || days < 1 || days > 366) throw userError('จำนวนวันต้องอยู่ระหว่าง 1 ถึง 366')
    const reason = input.reason.trim()
    if (!reason) throw userError('ใส่เหตุผล')
    if (reason.length > 300) throw userError('เหตุผลยาวเกิน 300 ตัวอักษร')
    const message = input.message.trim()
    if (message.length > 600) throw userError('ข้อความยาวเกิน 600 ตัวอักษร')
    return call(`learners/${input.id}/grant`, isGrant, {
      method: 'POST',
      scope: 'learners',
      operator: staff.user.email ?? undefined,
      body: { days, reason, message, author: staff.user.name || staff.user.email },
    })
  }, 'admin')
  if (r.ok) revalidatePath('/learners')
  return r
}

export async function addLearnerNote(input: { id: string; body: string }) {
  return act(async (staff) => {
    checkId(input.id)
    const body = input.body.trim()
    if (!body) throw userError('เขียนบันทึกก่อน')
    if (body.length > 1000) throw userError('บันทึกยาวเกิน 1,000 ตัวอักษร')
    return call(`learners/${input.id}/notes`, isOk, {
      method: 'POST',
      scope: 'learners',
      operator: staff.user.email ?? undefined,
      body: { body, author: staff.user.name || staff.user.email },
    })
  }, 'admin')
}

export async function signOutLearner(id: string) {
  const r = await act(async (staff) => {
    checkId(id)
    return call(`learners/${id}/sign-out`, isOk, { method: 'POST', scope: 'learners', operator: staff.user.email ?? undefined })
  }, 'admin')
  if (r.ok) revalidatePath('/learners')
  return r
}

export async function deleteLearner(id: string) {
  const r = await act(async (staff) => {
    checkId(id)
    const out = await call(`learners/${id}`, isOk, { method: 'DELETE', scope: 'learners', operator: staff.user.email ?? undefined })
    if (!out.ok) throw userError('ลบบัญชีไม่สำเร็จ')
    return out
  }, 'admin')
  if (r.ok) revalidatePath('/learners')
  return r
}
