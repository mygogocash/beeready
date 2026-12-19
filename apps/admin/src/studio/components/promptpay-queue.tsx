'use client'
import { useRouter } from 'next/navigation.js'
import { useState, useTransition } from 'react'

import { decidePayment } from '@/studio/actions/payments'
import { NativeSelect } from '@/studio/components/fields'
import { Notice, Table } from '@/studio/components/page'
import { formatDate } from '@/studio/questions'
import { Badge } from '@/studio/ui/badge'
import { Button } from '@/studio/ui/button'
import { Dialog } from '@/studio/ui/dialog'
import type { PromptPayReviewOrder, RejectReason } from '@/lib/promptpay-queue'

const REASON_LABEL: Record<string, string> = {
  amount: 'Wrong amount',
  receiver: 'Wrong receiver',
  too_old: 'Slip too old',
  duplicate: 'Duplicate slip',
  unreadable: 'Unreadable slip',
}

const REJECT_OPTIONS: { value: RejectReason; label: string }[] = [
  { value: 'amount', label: 'Wrong amount' },
  { value: 'receiver', label: 'Wrong receiver' },
  { value: 'too_old', label: 'Slip too old' },
  { value: 'duplicate', label: 'Duplicate slip' },
  { value: 'unreadable', label: 'Unreadable slip' },
]

function formatTimestamp(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return '—'
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return '—'
  return formatDate(d.toISOString())
}

function defaultReasonFor(order: PromptPayReviewOrder): RejectReason {
  if (order.reason && order.reason in REASON_LABEL) return order.reason as RejectReason
  return 'unreadable'
}

export function PromptPayQueue({ orders }: { orders: PromptPayReviewOrder[] }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ tone: 'negative' | 'positive'; text: string } | null>(null)
  const [pickedReasons, setPickedReasons] = useState<Record<string, RejectReason>>({})
  const [failedSlips, setFailedSlips] = useState<Record<string, true>>({})

  const reasonOf = (order: PromptPayReviewOrder): RejectReason => pickedReasons[order.id] ?? defaultReasonFor(order)

  const decide = (order: PromptPayReviewOrder, action: 'approve' | 'reject') => {
    const reason = action === 'reject' ? reasonOf(order) : undefined
    const label = action === 'approve'
      ? `Approve order ${order.id} (฿${order.amountThb.toLocaleString()}) and activate ${order.plan}?`
      : `Reject order ${order.id} (${REASON_LABEL[reason ?? ''] ?? reason})?`
    if (!window.confirm(label)) return

    setMsg(null)
    start(async () => {
      let res: { ok: boolean; data?: { status: 'paid' | 'rejected'; reason?: string }; error?: string }
      try {
        res = await decidePayment({ id: order.id, action, reason })
      } catch {
        res = { ok: false, error: 'The request did not reach the server. Check your connection and try again.' }
      }
      if (!res.ok) {
        return setMsg({ tone: 'negative', text: res.error ?? 'Failed.' })
      }
      setMsg({
        tone: 'positive',
        text: res.data?.status === 'paid' ? `Order ${order.id} approved.` : `Order ${order.id} rejected.`,
      })
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Table
        head={['Order', 'Learner', 'Plan / Amount', 'Slip / Reason', 'Submitted', 'Actions']}
        empty={
          !orders.length ? (
            <p className="border-t border-fu-line px-4 py-8 text-center text-[13px] text-fu-muted">
              No PromptPay slips waiting for review.
            </p>
          ) : undefined
        }
      >
        {orders.map((order) => {
          const slipSrc = order.hasSlip ? `/api/promptpay-slip/${order.id}` : null
          return (
            <tr key={order.id} className="border-t border-fu-line align-top">
              <td className="py-3 pl-4 font-fu-mono text-xs font-medium text-fu-ink whitespace-nowrap">
                {order.id}
              </td>
              <td className="py-3 pr-3 text-fu-body">
                <div>{order.email || '—'}</div>
                <div className="font-fu-mono text-[11px] text-fu-muted">{order.userId}</div>
              </td>
              <td className="py-3 pr-3 whitespace-nowrap">
                <div className="flex items-center gap-2">
                  <Badge>{order.plan}</Badge>
                  <span className="font-medium tabular-nums text-fu-ink">฿{order.amountThb.toLocaleString()}</span>
                </div>
              </td>
              <td className="py-3 pr-3">
                <div className="flex items-start gap-3">
                  {slipSrc ? (
                    failedSlips[order.id] ? (
                      <div className="flex flex-col items-start gap-1">
                        <a
                          href={slipSrc}
                          download
                          className="inline-flex h-8 items-center rounded-fu-xs border border-fu-line-strong bg-fu-surface px-2.5 text-xs font-medium text-fu-ink hover:bg-fu-hover"
                        >
                          Download slip
                        </a>
                        <span className="text-[11px] text-fu-muted">HEIC/preview unavailable in this browser</span>
                      </div>
                    ) : (
                      <Dialog
                        title={`Slip · ${order.id}`}
                        description={`${order.email || order.userId} · ${order.plan} · ฿${order.amountThb.toLocaleString()}`}
                        trigger={
                          <button
                            type="button"
                            className="group relative shrink-0 overflow-hidden rounded-fu-xs border border-fu-line bg-fu-sunken focus-visible:outline-2 focus-visible:outline-fu-accent"
                            aria-label={`View slip for ${order.id}`}
                          >
                            <img
                              src={slipSrc}
                              alt={`PromptPay slip for ${order.id}`}
                              className="h-14 w-12 object-cover transition-transform group-hover:scale-105"
                              onError={() => setFailedSlips((prev) => ({ ...prev, [order.id]: true }))}
                            />
                          </button>
                        }
                      >
                        <div className="flex flex-col items-center gap-3 rounded-fu-sm bg-fu-sunken p-2">
                          <img
                            src={slipSrc}
                            alt={`Full PromptPay slip for ${order.id}`}
                            className="max-h-[70vh] w-auto rounded-fu-xs object-contain"
                            onError={() => setFailedSlips((prev) => ({ ...prev, [order.id]: true }))}
                          />
                          <a
                            href={slipSrc}
                            download
                            className="text-xs font-medium text-fu-accent-text hover:underline"
                          >
                            Download original slip
                          </a>
                        </div>
                      </Dialog>
                    )
                  ) : (
                    <span className="text-xs text-fu-muted">No slip</span>
                  )}
                  <div className="flex flex-col gap-1 text-xs">
                    <span className="tabular-nums text-fu-body">
                      Slip amount: {order.slipAmount !== null ? `฿${order.slipAmount.toLocaleString()}` : '—'}
                    </span>
                    {order.reason && (
                      <Badge tone="warning">{REASON_LABEL[order.reason] ?? order.reason}</Badge>
                    )}
                  </div>
                </div>
              </td>
              <td className="whitespace-nowrap py-3 pr-3 text-xs text-fu-muted">
                <div>{formatTimestamp(order.createdAt)}</div>
                {order.checkedAt != null && (
                  <div className="text-[11px] text-fu-faint">Checked {formatTimestamp(order.checkedAt)}</div>
                )}
              </td>
              <td className="py-3 pr-4">
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button size="sm" variant="accent" disabled={pending} onClick={() => decide(order, 'approve')}>
                    Approve
                  </Button>
                  <NativeSelect
                    aria-label={`Reject reason for ${order.id}`}
                    value={reasonOf(order)}
                    disabled={pending}
                    onChange={(e) =>
                      setPickedReasons((prev) => ({ ...prev, [order.id]: e.target.value as RejectReason }))
                    }
                    options={REJECT_OPTIONS}
                    className="h-8 text-xs"
                  />
                  <Button size="sm" variant="danger" disabled={pending} onClick={() => decide(order, 'reject')}>
                    Reject
                  </Button>
                </div>
              </td>
            </tr>
          )
        })}
      </Table>
    </div>
  )
}
