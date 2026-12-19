'use server'
import { revalidatePath } from 'next/cache.js'

import { decidePromptPayReview, isRejectReason, isValidOrderId, type RejectReason } from '@/lib/promptpay-queue'
import { act } from '@/studio/server'

/** Approves or rejects a PromptPay slip awaiting manual review (admins only). */
export async function decidePayment(input: { id: string; action: string; reason?: string }) {
  const result = await act(async () => {
    if (!isValidOrderId(input.id)) throw new Error('Invalid order ID.')
    if (input.action !== 'approve' && input.action !== 'reject') throw new Error('Unknown action.')

    let decision: { action: 'approve' } | { action: 'reject'; reason: RejectReason }
    if (input.action === 'approve') {
      decision = { action: 'approve' }
    } else {
      if (!input.reason || !isRejectReason(input.reason)) {
        throw new Error('Choose a rejection reason.')
      }
      decision = { action: 'reject', reason: input.reason }
    }

    const res = await decidePromptPayReview(process.env as Record<string, string | undefined>, input.id, decision)
    if (res.state === 'off') throw new Error('PromptPay review queue is not configured.')
    if (res.state === 'error') throw new Error(res.message)
    return { status: res.status, reason: res.reason }
  }, 'admin')
  revalidatePath('/payments')
  return result
}
