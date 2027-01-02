'use client'
import { orderRef } from '@beeready/shared'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { type ReactNode, useEffect, useRef, useState, useTransition } from 'react'

import { SLIP_MAX_BYTES, SLIP_REASON_TH, slipGap, type ResolveAction, type SlipDetail } from '@/lib/slips-labels'
import { addSlipNote, decideSlip, loadSlip, resolveSlip } from '@/studio/actions/slips'
import { Notice } from '@/studio/components/page'
import { PLAN_TH } from '@/studio/labels'
import { formatDate, formatTHB } from '@/studio/questions'
import { Button } from '@/studio/ui/button'
import { Icon } from '@/studio/ui/icons'

type Step = { label: string; sub: string; state: 'done' | 'bad' | 'next' }
const money = (n: number) => formatTHB(n).replace(' THB', '')
const timeOf = (ms: number | null) => (ms ? formatDate(ms).split(' · ')[1] ?? '' : '')

/** Where the order is, as the five steps on the canvas (a3c / a3 / a3b). */
function steps(d: SlipDetail): Step[] {
  const gap = slipGap(d)
  const head: Step[] = [
    { label: 'สร้าง QR', sub: timeOf(d.createdAt), state: 'done' },
    { label: 'ส่งสลิป', sub: timeOf(d.checkedAt), state: d.checkedAt ? 'done' : 'next' },
  ]
  const amountCase = d.reason === 'amount' || d.reason === 'refunded' || (d.status === 'paid' && gap > 0.001)
  if (amountCase) {
    const check: Step = { label: 'ระบบตรวจ', sub: gap < 0 ? 'ยอดขาด' : 'ยอดเกิน', state: 'bad' }
    if (d.status === 'paid' && d.refundThb == null) return [...head, check, { label: 'ได้สิทธิ์', sub: timeOf(d.decidedAt ?? d.paidAt), state: 'done' }, { label: 'คืนส่วนเกิน', sub: 'รอแนบสลิป', state: 'next' }]
    if (d.status === 'paid') return [...head, check, { label: 'ได้สิทธิ์', sub: timeOf(d.paidAt), state: 'done' }, { label: gap > 0 ? 'คืนส่วนเกิน' : 'โอนเพิ่มแล้ว', sub: timeOf(d.decidedAt), state: 'done' }]
    if (d.reason === 'refunded') return [...head, check, { label: 'ติดต่อ LINE', sub: 'ลูกค้าแจ้งแล้ว', state: 'done' }, { label: 'คืนเงินแล้ว', sub: timeOf(d.decidedAt), state: 'done' }]
    return [...head, check, { label: 'ติดต่อ LINE', sub: 'รอลูกค้าแจ้ง', state: 'bad' }, { label: 'ปิดรายการ', sub: '', state: 'next' }]
  }
  if (d.status === 'review') return [...head, { label: 'ระบบตรวจ', sub: (SLIP_REASON_TH[d.reason ?? 'unreadable'] ?? 'ส่งให้ทีม').replace('ระบบตรวจ', ''), state: 'bad' }, { label: 'ทีมตรวจ', sub: '', state: 'next' }, { label: 'ได้สิทธิ์', sub: '', state: 'next' }]
  if (d.status === 'paid')
    return d.decidedBy
      ? [...head, { label: 'ระบบตรวจ', sub: 'ส่งให้ทีม', state: 'bad' }, { label: 'ทีมอนุมัติ', sub: d.decidedBy, state: 'done' }, { label: 'ได้สิทธิ์', sub: timeOf(d.paidAt), state: 'done' }]
      : [...head, { label: 'ระบบตรวจ', sub: 'ผ่าน', state: 'done' }, { label: 'ได้สิทธิ์', sub: timeOf(d.paidAt), state: 'done' }]
  return [...head, { label: 'ระบบตรวจ', sub: '', state: 'bad' }, { label: 'ไม่ผ่าน', sub: SLIP_REASON_TH[d.reason ?? ''] ?? '', state: 'bad' }]
}

function Steps({ list }: { list: Step[] }) {
  return (
    <ol className="flex items-start">
      {list.map((s, i) => (
        <li key={i} className="relative flex flex-1 flex-col items-center text-center">
          {i > 0 && <span className="absolute right-1/2 top-[13px] h-px w-full bg-fu-line" aria-hidden />}
          <span
            className={`relative grid size-7 place-items-center rounded-full text-[13px] font-bold ${
              s.state === 'done' ? 'bg-fu-positive text-white' : s.state === 'bad' ? 'bg-fu-warning text-white' : 'border border-fu-line-strong bg-fu-surface text-fu-muted'
            }`}
          >
            {s.state === 'done' ? '✓' : s.state === 'bad' ? '!' : i + 1}
          </span>
          <span className="mt-1.5 text-[13px] font-medium text-fu-ink">{s.label}</span>
          {s.sub && <span className="text-[12px] text-fu-muted">{s.sub}</span>}
        </li>
      ))}
    </ol>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6 first:mt-0">
      <h3 className="mb-2.5 text-[16px] font-bold text-fu-ink">{title}</h3>
      {children}
    </section>
  )
}

function SlipImage({ d, kind, label }: { d: SlipDetail; kind: 'slip' | 'extra' | 'refund'; label: string }) {
  const src = `/api/slip-file/${d.id}/${kind}`
  return (
    <figure className="overflow-hidden rounded-fu-lg border border-fu-line bg-fu-sunken">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={label} className="max-h-[420px] w-full object-contain" />
      <figcaption className="flex items-center justify-between border-t border-fu-line bg-fu-surface px-3 py-2 text-[13px] text-fu-muted">
        {label}
        <a href={src} target="_blank" rel="noreferrer" className="font-medium text-fu-ink underline">ดูเต็มจอ</a>
      </figcaption>
    </figure>
  )
}

function FilePick({ name, label, file, onPick }: { name: string; label: string; file: File | null; onPick: (f: File | null) => void }) {
  return (
    <label className="br-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-fu-md border border-fu-line-strong bg-fu-surface px-3.5 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">
      <Icon name="upload" size={16} />
      <span className="max-w-48 truncate">{file ? file.name : label}</span>
      <input type="file" name={name} accept="image/jpeg,image/png,image/webp,image/heic" className="sr-only" onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
    </label>
  )
}

function Option({ title, line, children, done }: { title: string; line: string; children?: ReactNode; done?: string }) {
  return (
    <div className="rounded-fu-lg border border-fu-line px-4 py-3">
      <div className="text-[15px] font-bold text-fu-ink">{title}</div>
      <div className="text-[13px] text-fu-muted">{line}</div>
      {done ? <div className="mt-2 text-[14px] font-medium text-fu-positive-text">✓ {done}</div> : <div className="mt-3 flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

/** One PromptPay order: progress, the slip beside its checks, the decision, team notes (a3c / a3 / a3b). */
export function SlipPanel({
  id,
  closeHref,
  initialData,
  initialError,
}: {
  id: string
  closeHref: string
  initialData?: SlipDetail | null
  initialError?: string | null
}) {
  const router = useRouter()
  const [d, setD] = useState<SlipDetail | null>(initialData ?? null)
  const [error, setError] = useState<string | null>(initialError ?? null)
  const [msg, setMsg] = useState<{ tone: 'positive' | 'negative'; text: string } | null>(null)
  const [pending, start] = useTransition()
  const [ticks, setTicks] = useState<boolean[]>([false, false, false, false])
  const [files, setFiles] = useState<Record<string, File | null>>({})
  const [note, setNote] = useState('')
  const skipInitialFetch = useRef(initialData !== undefined || initialError !== undefined)

  const OFFLINE = 'ส่งไม่ถึงระบบ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง'
  const reload = () =>
    loadSlip(id)
      .then((r) => (r.ok && r.data ? setD(r.data) : setError(r.error ?? 'โหลดไม่ได้')))
      .catch(() => setError(OFFLINE))
  useEffect(() => {
    if (skipInitialFetch.current) {
      skipInitialFetch.current = false
      return
    }
    void reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && router.push(closeHref, { scroll: false })
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [router, closeHref])

  const done = (r: { ok: boolean; error?: string }, text: string) => {
    if (!r.ok) return setMsg({ tone: 'negative', text: r.error ?? 'ทำไม่สำเร็จ' })
    setMsg({ tone: 'positive', text })
    setFiles({})
    void reload()
    router.refresh()
  }
  const decide = (action: 'approve' | 'reject', reason?: string) =>
    start(async () => {
      try {
        done(await decideSlip({ id, action, reason }), action === 'approve' ? 'อนุมัติแล้ว ผู้เรียนได้สิทธิ์ทันที' : 'บันทึกว่าไม่ผ่านแล้ว')
      } catch {
        setMsg({ tone: 'negative', text: OFFLINE })
      }
    })
  const resolve = (action: ResolveAction, file: File | null, text: string) => {
    if (file && file.size > SLIP_MAX_BYTES) return setMsg({ tone: 'negative', text: 'รูปใหญ่เกิน 2 MB' })
    start(async () => {
      const form = new FormData()
      form.set('id', id)
      form.set('action', action)
      if (file) form.set('file', file)
      try {
        done(await resolveSlip(form), text)
      } catch {
        setMsg({ tone: 'negative', text: OFFLINE })
      }
    })
  }
  const pick = (k: string) => (f: File | null) => {
    if (f && f.size > SLIP_MAX_BYTES) {
      setMsg({ tone: 'negative', text: 'รูปใหญ่เกิน 2 MB' })
      setFiles((x) => ({ ...x, [k]: null }))
      return
    }
    setFiles((x) => ({ ...x, [k]: f }))
  }

  const gap = d ? slipGap(d) : 0
  const plan = d ? PLAN_TH[d.plan] ?? d.plan : ''
  const tag = !d ? '' : d.status === 'paid' && d.refundThb != null ? 'คืนส่วนเกินแล้ว' : d.status === 'review' ? SLIP_REASON_TH[d.reason ?? 'unreadable'] ?? 'รอตรวจ' : gap < -0.001 ? `ยอดขาด ${money(-gap)}` : gap > 0.001 ? `ยอดเกิน ${money(gap)}` : d.status === 'paid' ? 'ผ่าน' : SLIP_REASON_TH[d.reason ?? ''] ?? 'ไม่ผ่าน'
  const review = d?.status === 'review'
  const under = d?.status === 'rejected' && d.reason === 'amount' && gap < 0
  const over = !!d && gap > 0 && ((d.status === 'rejected' && d.reason === 'amount') || d.status === 'paid')

  const checks: [string, ReactNode][] = d
    ? [
        ['ยอดเงิน', d.slipAmount != null ? <>{formatTHB(d.slipAmount)}{Math.abs(gap) > 0.001 && <span className="ml-1.5 text-fu-negative-text">ต้องจ่าย {money(d.amount)}</span>}</> : <span className="text-fu-muted">ดูจากสลิป · ต้องจ่าย {formatTHB(d.amount)}</span>],
        ['ผู้รับ', 'พร้อมเพย์ของ BeeReady'],
        ['วันที่โอน', <span key="t" className="text-fu-muted">ดูจากสลิป · หลัง {formatDate(d.createdAt)}</span>],
        ['เลขที่รายการ', d.transRef ? `ใหม่ ไม่เคยใช้ (${d.transRef})` : 'ระบบเช็กซ้ำไม่ได้'],
      ]
    : []

  return (
    <>
      <div className="br-scrim fixed inset-0 z-30 bg-fu-scrim" onClick={() => router.push(closeHref, { scroll: false })} aria-hidden />
      <aside role="dialog" aria-label="สลิป" className="br-panel fixed inset-y-2 right-2 z-40 flex w-[min(760px,calc(100vw-16px))] flex-col overflow-hidden rounded-fu-xl border border-fu-line bg-fu-surface shadow-fu-overlay">
        <header className="flex items-start justify-between gap-3 border-b border-fu-line px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[20px] font-bold leading-7 text-fu-ink">{d ? `${d.username ?? d.email ?? 'ผู้เรียน'} · ${formatTHB(d.amount)}` : '…'}</span>
              {d && <span className={`rounded-full px-2 py-0.5 text-[12px] font-medium ${d.status === 'paid' && Math.abs(gap) < 0.001 ? 'bg-fu-positive-soft text-fu-positive-text' : 'bg-fu-warning-soft text-fu-warning-text'}`}>{tag}</span>}
            </div>
            {d && (
              <div className="text-[13px] text-fu-muted">
                ส่งสลิป {formatDate(d.checkedAt ?? d.createdAt)} · คำสั่งซื้อ <span className="font-fu-mono">{orderRef(d.id)}</span> · {plan}
              </div>
            )}
          </div>
          <Link href={closeHref} scroll={false} aria-label="ปิด" className="br-press rounded-fu-md p-1.5 text-fu-muted hover:bg-fu-hover hover:text-fu-ink">
            <Icon name="x" size={18} />
          </Link>
        </header>
        <div className="br-page flex-1 overflow-y-auto px-5 py-5">
          {error && <Notice tone="negative">{error}</Notice>}
          {msg && <div className="mb-4"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
          {d && (
            <>
              <Section title="ความคืบหน้า">
                <Steps list={steps(d)} />
              </Section>
              <Section title="ตรวจและตัดสิน">
                <div className="grid gap-4 md:grid-cols-[260px_1fr]">
                  <div className="flex flex-col gap-3">
                    {d.hasSlip ? <SlipImage d={d} kind="slip" label="สลิปของลูกค้า" /> : <p className="rounded-fu-lg border border-fu-line bg-fu-sunken px-3 py-4 text-[13px] text-fu-muted">ลบสลิปแล้วหลังรายการปิด ตาม PDPA</p>}
                    {d.hasExtra && <SlipImage d={d} kind="extra" label={`สลิปโอนเพิ่ม ${d.extraThb != null ? money(d.extraThb) : ''}`} />}
                    {d.hasRefund && <SlipImage d={d} kind="refund" label={`สลิปโอนคืน ${d.refundThb != null ? money(d.refundThb) : ''}`} />}
                  </div>
                  <div className="min-w-0">
                    <div className="mb-2 text-[14px] font-medium text-fu-ink">1 · เทียบสลิปกับคำสั่งซื้อ</div>
                    <div className="rounded-fu-lg border border-fu-line">
                      {checks.map(([k, v], i) => (
                        <div key={k} className="flex items-center gap-3 px-4 py-2.5 text-[14px]">
                          <span className="w-24 shrink-0 text-fu-muted">{k}</span>
                          <span className="min-w-0 flex-1 text-fu-ink">{v}</span>
                          {review && (
                            <label className="flex shrink-0 items-center gap-1.5 text-[13px] text-fu-ink">
                              <input type="checkbox" checked={ticks[i]} onChange={(e) => setTicks((t) => t.map((x, j) => (j === i ? e.target.checked : x)))} className="size-4 accent-[var(--fu-accent)]" />
                              ตรง
                            </label>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="mb-2 mt-5 text-[14px] font-medium text-fu-ink">2 · ตัดสิน</div>
                    {review && (
                      <div className="flex flex-col gap-3">
                        <div>
                          <Button disabled={pending || ticks.some((t) => !t)} onClick={() => decide('approve')}>อนุมัติ ให้สิทธิ์{plan}</Button>
                          <p className="mt-1.5 text-[12px] text-fu-muted">ติ๊ก “ตรง” ครบ 4 ข้อแล้วกดได้ · อนุมัติแล้วยกเลิกไม่ได้</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[14px] text-fu-muted">
                          ไม่ผ่าน:
                          <Button variant="danger" size="sm" disabled={pending} onClick={() => decide('reject', 'not_slip')}>ไม่ใช่รูปสลิป</Button>
                          <Button variant="danger" size="sm" disabled={pending} onClick={() => decide('reject', 'incomplete')}>ชำระไม่สำเร็จ</Button>
                        </div>
                        <p className="text-[12px] text-fu-muted">ไม่ผ่านแล้ว ลูกค้าจะเห็นเหตุผลและปุ่มส่งสลิปใหม่</p>
                      </div>
                    )}
                    {under && d && (
                      <div className="flex flex-col gap-3">
                        <Option title="ก. ลูกค้าโอนเพิ่ม" line={`แนบสลิปที่โอนเพิ่ม ${formatTHB(-gap)} ระบบรวมยอดให้`}>
                          <FilePick name="extra" label="แนบสลิปโอนเพิ่ม" file={files.extra ?? null} onPick={pick('extra')} />
                          <Button disabled={pending || !files.extra} onClick={() => resolve('topup', files.extra ?? null, 'ยอดครบแล้ว ผู้เรียนได้สิทธิ์ทันที')}>ยอดครบ ให้สิทธิ์{plan}</Button>
                        </Option>
                        <Option title="ข. คืนเงิน ยกเลิกคำสั่งซื้อ" line={`โอนคืน ${formatTHB(d.slipAmount ?? 0)} แล้วแนบสลิปโอนคืน`}>
                          <FilePick name="refund" label="แนบสลิปโอนคืน" file={files.refund ?? null} onPick={pick('refund')} />
                          <Button variant="secondary" disabled={pending || !files.refund} onClick={() => resolve('refund', files.refund ?? null, 'บันทึกว่าคืนเงินแล้ว')}>บันทึกว่าคืนเงินแล้ว</Button>
                        </Option>
                      </div>
                    )}
                    {over && d && (
                      <div className="flex flex-col gap-3">
                        <Option title="ก. ให้สิทธิ์ก่อน" line={`ยอดพอสำหรับ${plan} ลูกค้าเริ่มเรียนได้เลย`} done={d.status === 'paid' ? `ให้สิทธิ์แล้ว ${formatDate(d.paidAt)}` : undefined}>
                          <Button disabled={pending} onClick={() => resolve('grant', null, 'ให้สิทธิ์แล้ว เหลือคืนส่วนเกิน')}>อนุมัติ ให้สิทธิ์{plan}</Button>
                        </Option>
                        <Option title="ข. คืนส่วนเกิน" line={`โอนคืน ${formatTHB(gap)} ตามบัญชีที่ลูกค้าแจ้งใน LINE`} done={d.refundThb != null ? `คืนแล้ว ${formatTHB(d.refundThb)} · ${formatDate(d.decidedAt)}` : undefined}>
                          <FilePick name="refund" label="แนบสลิปโอนคืน" file={files.refund ?? null} onPick={pick('refund')} />
                          <Button variant="secondary" disabled={pending || !files.refund || d.status !== 'paid'} onClick={() => resolve('refund_excess', files.refund ?? null, 'บันทึกว่าคืนส่วนเกินแล้ว')}>บันทึกว่าคืนส่วนเกินแล้ว</Button>
                          {d.status !== 'paid' && <span className="text-[12px] text-fu-muted">ให้สิทธิ์ก่อนแล้วกดได้</span>}
                        </Option>
                      </div>
                    )}
                    {!review && !under && !over && (
                      <p className="text-[14px] text-fu-muted">
                        {d.status === 'paid' ? `ผ่านแล้ว${d.decidedBy ? ` · อนุมัติโดย ${d.decidedBy}` : ' · ระบบตรวจเอง'} · ${formatDate(d.paidAt)}` : `ปิดแล้ว · ${SLIP_REASON_TH[d.reason ?? ''] ?? 'ไม่ผ่าน'}${d.decidedBy ? ` · โดย ${d.decidedBy}` : ''}`}
                      </p>
                    )}
                  </div>
                </div>
              </Section>
              <Section title="บันทึกของทีม">
                {d.notes.length > 0 && (
                  <ul className="br-rows mb-3 flex flex-col gap-3">
                    {d.notes.map((n) => (
                      <li key={n.id} className="flex gap-2.5">
                        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-fu-sunken text-[12px] font-bold text-fu-ink">{n.author.slice(0, 1).toUpperCase()}</span>
                        <div className="min-w-0 leading-5">
                          <div className="whitespace-pre-wrap text-[14px] text-fu-ink">{n.body}</div>
                          <div className="text-[12px] text-fu-muted">{n.author} · {formatDate(n.created_at)}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!note.trim()) return
                    start(async () => {
                      try {
                        const r = await addSlipNote({ id, userId: d.userId, body: note })
                        if (!r.ok) return setMsg({ tone: 'negative', text: r.error ?? 'บันทึกไม่ได้' })
                        setNote('')
                        void reload()
                      } catch {
                        setMsg({ tone: 'negative', text: OFFLINE })
                      }
                    })
                  }}
                >
                  <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="เพิ่มบันทึก…" aria-label="บันทึกของทีม" className="h-9 flex-1 rounded-fu-md border border-fu-line-strong bg-fu-surface px-3 text-[14px] text-fu-ink outline-none focus:border-fu-series-2" />
                  <Button variant="secondary" disabled={pending || !note.trim()}>บันทึก</Button>
                </form>
              </Section>
            </>
          )}
        </div>
      </aside>
    </>
  )
}
