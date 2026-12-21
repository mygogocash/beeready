'use server'
import { revalidatePath } from 'next/cache.js'

import { isLearnerDetail, isLearnerId, isOk } from '@/lib/learners'
import { workerAdmin } from '@/lib/worker-admin'
import { act } from '@/studio/server'

const env = () => process.env as Record<string, string | undefined>
const isGrant = (b: unknown): b is { ok: boolean; until: number; mailed: boolean } => isOk(b) && typeof (b as { until?: unknown }).until === 'number'

async function call<T>(path: string, isValid: (b: unknown) => b is T, init?: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown }): Promise<T> {
  const res = await workerAdmin(env(), path, isValid, init)
  if (res.state === 'off') throw new Error('ยังไม่ได้เชื่อมแอดมินกับแอป')
  if (res.state === 'error') throw new Error(res.message)
  return res.data
}

const checkId = (id: string) => {
  if (!isLearnerId(id)) throw new Error('รหัสผู้เรียนไม่ถูกต้อง')
}

/** One learner's whole record for the side panel (admins only). */
export async function loadLearner(id: string) {
  return act(async () => {
    checkId(id)
    return call(`learners/${id}`, isLearnerDetail)
  }, 'admin')
}

export async function grantDays(input: { id: string; days: number; reason: string; message: string }) {
  const r = await act(async (staff) => {
    checkId(input.id)
    const days = Math.floor(Number(input.days))
    if (!Number.isFinite(days) || days < 1 || days > 366) throw new Error('จำนวนวันต้องอยู่ระหว่าง 1 ถึง 366')
    if (!input.reason.trim()) throw new Error('ใส่เหตุผล')
    return call(`learners/${input.id}/grant`, isGrant, {
      method: 'POST',
      body: { days, reason: input.reason, message: input.message, author: staff.user.name || staff.user.email },
    })
  }, 'admin')
  revalidatePath('/learners')
  return r
}

export async function addLearnerNote(input: { id: string; body: string }) {
  return act(async (staff) => {
    checkId(input.id)
    if (!input.body.trim()) throw new Error('เขียนบันทึกก่อน')
    return call(`learners/${input.id}/notes`, isOk, { method: 'POST', body: { body: input.body, author: staff.user.name || staff.user.email } })
  }, 'admin')
}

export async function signOutLearner(id: string) {
  const r = await act(async () => {
    checkId(id)
    return call(`learners/${id}/sign-out`, isOk, { method: 'POST' })
  }, 'admin')
  revalidatePath('/learners')
  return r
}

export async function deleteLearner(id: string) {
  const r = await act(async () => {
    checkId(id)
    const out = await call(`learners/${id}`, isOk, { method: 'DELETE' })
    if (!out.ok) throw new Error('ลบบัญชีไม่สำเร็จ')
    return out
  }, 'admin')
  revalidatePath('/learners')
  return r
}
