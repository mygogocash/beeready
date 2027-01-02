'use server'
import { revalidatePath } from 'next/cache.js'

import { isOk } from '@/lib/learners'
import { decidePromptPayReview, isRejectReason, isValidOrderId } from '@/lib/promptpay-queue'
import { isSlipDetail, resolveSlipOrder } from '@/lib/slips'
import { RESOLVE_ACTIONS, SLIP_MAX_BYTES, type ResolveAction } from '@/lib/slips-labels'
import { getAdminWorkerEnv, workerAdmin } from '@/lib/worker-admin'
import { act } from '@/studio/server'

const env = () => getAdminWorkerEnv()
const checkId = (id: string) => {
  if (!isValidOrderId(id)) throw new Error('เลขคำสั่งซื้อไม่ถูกต้อง')
}
const authorOf = (staff: { user: { name?: string | null; email?: string | null } }) => staff.user.name || staff.user.email || 'ทีม'
const operatorOf = (staff: { user: { email?: string | null } }) => staff.user.email ?? undefined

/** One order's case for the side panel (admins only). */
export async function loadSlip(id: string) {
  return act(async (staff) => {
    checkId(id)
    const r = await workerAdmin(await env(), `slips/${id}`, isSlipDetail, { scope: 'slips', operator: operatorOf(staff) })
    if (r.state === 'off') throw new Error('ยังไม่ได้เชื่อมแอดมินกับแอป')
    if (r.state === 'error') throw new Error(r.message)
    return r.data
  }, 'admin')
}

/** Review tab: approve (grants the plan) or fail it with a reason the learner sees. */
export async function decideSlip(input: { id: string; action: 'approve' | 'reject'; reason?: string }) {
  const r = await act(async (staff) => {
    checkId(input.id)
    if (input.action !== 'approve' && input.action !== 'reject') throw new Error('ไม่รู้จักคำสั่งนี้')
    if (input.action === 'reject' && !(input.reason && isRejectReason(input.reason))) throw new Error('เลือกเหตุผลที่ไม่ผ่าน')
    const res = await decidePromptPayReview(
      await env(),
      input.id,
      input.action === 'approve' ? { action: 'approve' } : { action: 'reject', reason: input.reason as never },
      undefined,
      authorOf(staff),
      operatorOf(staff),
    )
    if (res.state === 'off') throw new Error('ยังไม่ได้เชื่อมแอดมินกับแอป')
    if (res.state === 'error') throw new Error(res.message)
    return { status: res.status }
  }, 'admin')
  if (r.ok) revalidatePath('/payments')
  return r
}

/** Paid more or less: record the extra slip, our refund, or grant now (form: id, action, file). */
export async function resolveSlip(form: FormData) {
  const r = await act(async (staff) => {
    const id = String(form.get('id') ?? '')
    const action = String(form.get('action') ?? '') as ResolveAction
    checkId(id)
    if (!RESOLVE_ACTIONS.includes(action)) throw new Error('ไม่รู้จักคำสั่งนี้')
    const file = form.get('file')
    const f = file instanceof File && file.size ? file : null
    if (action !== 'grant' && !f) throw new Error('แนบสลิปก่อน')
    if (f && f.size > SLIP_MAX_BYTES) throw new Error('รูปใหญ่เกิน 2 MB')
    const res = await resolveSlipOrder(await env(), id, action, authorOf(staff), f, undefined, operatorOf(staff))
    if (res.ok === false) throw new Error(res.message)
    return { ok: true }
  }, 'admin')
  if (r.ok) revalidatePath('/payments')
  return r
}

/** A team note on this order (shown in the order's panel and the learner's). */
export async function addSlipNote(input: { id: string; userId: string; body: string }) {
  return act(async (staff) => {
    checkId(input.id)
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(input.userId)) throw new Error('รหัสผู้เรียนไม่ถูกต้อง')
    const body = input.body.trim()
    if (!body) throw new Error('พิมพ์บันทึกก่อน')
    const r = await workerAdmin(await env(), `learners/${input.userId}/notes`, isOk, {
      method: 'POST',
      scope: 'learners',
      operator: operatorOf(staff),
      body: { body, author: authorOf(staff), ref: input.id },
    })
    if (r.state === 'off') throw new Error('ยังไม่ได้เชื่อมแอดมินกับแอป')
    if (r.state === 'error') throw new Error(r.message)
    return { ok: true }
  }, 'admin')
}
