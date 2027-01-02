'use client'
import { kruMajor } from '@beeready/shared'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { type ReactNode, useEffect, useRef, useState, useTransition } from 'react'

import { PROVIDER_TH, STATE_TH, type LearnerDetail, type LearnerPass } from '@/lib/learners'
import { addLearnerNote, deleteLearner, grantDays, loadLearner, signOutLearner } from '@/studio/actions/learners'
import { LearnerAvatar } from '@/studio/components/avatar'
import { LOGO_COLOR } from '@/studio/components/brand-logo'
import { Notice } from '@/studio/components/page'
import { PLAN_TH } from '@/studio/labels'
import { formatDate, formatDay, formatRecent, formatTHB } from '@/studio/questions'
import { Button } from '@/studio/ui/button'
import { Dialog } from '@/studio/ui/dialog'
import { Icon } from '@/studio/ui/icons'

const DAY = 86_400_000
type View = { page: 'main' } | { page: 'days' } | { page: 'slip'; pass: LearnerPass }

const KIND_TH: Record<string, string> = { set: 'ชุดข้อสอบ', quiz: 'บทเรียน', mistakes: 'ทบทวนข้อผิด', daily: 'แผนวันนี้' }
const ORDER_TH: Record<string, string> = { paid: 'ผ่าน', review: 'รอทีมตรวจ', rejected: 'ไม่ผ่าน', expired: 'หมดเวลา' }
const REASON_TH: Record<string, string> = {
  unreadable: 'อ่านสลิปไม่ได้',
  amount: 'ยอดไม่ตรง',
  receiver: 'ผู้รับเงินไม่ตรง',
  too_old: 'สลิปเก่ากว่าคำสั่งซื้อ',
  duplicate: 'สลิปถูกใช้ไปแล้ว',
  not_slip: 'ไม่ใช่รูปสลิป',
  incomplete: 'การโอนไม่สำเร็จ',
  refunded: 'คืนเงินแล้ว',
}

/** How a pass was paid, from what was recorded: never guesses, the accounts use it. */
function paidWith(p: LearnerPass) {
  if (p.method === 'promptpay' || p.id.startsWith('pp_')) return 'พร้อมเพย์'
  return p.method === 'card' ? 'บัตร' : 'ไม่ทราบช่องทาง'
}

function passLabel(p: LearnerPass) {
  if (p.plan === 'grant') return 'ทีมเพิ่มวันใช้'
  return `${PLAN_TH[p.plan] ?? p.plan} · ${paidWith(p)}`
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-6 first:mt-0">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h3 className="text-[16px] font-bold text-fu-ink">{title}</h3>
        {aside && <span className="text-[14px] text-fu-muted">{aside}</span>}
      </div>
      {children}
    </section>
  )
}

function Box({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-fu-lg border border-fu-line bg-fu-surface ${className}`}>{children}</div>
}

function MiniTable({ head, rows, align }: { head: string[]; rows: ReactNode[][]; align?: ('left' | 'right')[] }) {
  return (
    <Box className="overflow-hidden">
      <table className="w-full text-left text-[14px]">
        <thead className="bg-fu-sunken text-[12px] text-fu-muted">
          <tr>
            {head.map((h, i) => (
              <th key={i} className={`py-2 font-normal ${i === 0 ? 'pl-4' : 'pl-2'} ${i === head.length - 1 ? 'pr-4' : ''} ${align?.[i] === 'right' ? 'text-right' : ''}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="br-rows">
          {rows.map((r, j) => (
            <tr key={j} className="border-t border-fu-line">
              {r.map((cell, i) => (
                <td key={i} className={`py-2.5 align-top ${i === 0 ? 'pl-4' : 'pl-2'} ${i === r.length - 1 ? 'pr-4' : ''} ${align?.[i] === 'right' ? 'text-right' : ''}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Box>
  )
}

function Pill({ tone, children }: { tone: 'positive' | 'warning' | 'negative' | 'neutral'; children: ReactNode }) {
  const c = {
    positive: 'bg-fu-positive-soft text-fu-positive-text',
    warning: 'bg-fu-warning-soft text-fu-warning-text',
    negative: 'bg-fu-negative-soft text-fu-negative-text',
    neutral: 'bg-fu-sunken text-fu-muted',
  }[tone]
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[12px] font-medium ${c}`}>{children}</span>
}

/** One learner, opened from the list: a side panel; its actions open as pages inside it (L, 2026-12-21). */
export function LearnerPanel({
  id,
  closeHref,
  initialData,
  initialError,
}: {
  id: string
  closeHref: string
  initialData?: LearnerDetail | null
  initialError?: string | null
}) {
  const router = useRouter()
  const [data, setData] = useState<LearnerDetail | null>(initialData ?? null)
  const [error, setError] = useState<string | null>(initialError ?? null)
  const [view, setView] = useState<View>({ page: 'main' })
  const [msg, setMsg] = useState<{ tone: 'positive' | 'negative'; text: string } | null>(null)
  const [pending, start] = useTransition()
  const [confirm, setConfirm] = useState<'signout' | 'delete' | null>(null)
  const skipInitialFetch = useRef(initialData !== undefined || initialError !== undefined)

  const OFFLINE = 'ส่งไม่ถึงระบบ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง'
  const reload = () =>
    loadLearner(id)
      .then((r) => {
        if (r.ok && r.data) setData(r.data)
        else setError(r.error ?? 'โหลดไม่ได้')
      })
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

  const close = () => router.push(closeHref, { scroll: false })
  const name = data?.username ?? data?.email ?? ''

  const head =
    view.page === 'main' ? (
      <div className="flex items-center gap-3">
        <LearnerAvatar id={data?.profile?.avatar?.id} color={data?.profile?.avatar?.color} size={48} />
        <div className="min-w-0">
          <div className="truncate text-[20px] font-bold leading-7 text-fu-ink">{name || '…'}</div>
          {data && <div className="text-[13px] text-fu-muted">สมัคร {formatDate(data.createdAt)}</div>}
        </div>
      </div>
    ) : (
      <div className="flex items-start gap-2">
        <button type="button" aria-label="กลับ" onClick={() => (setMsg(null), setView({ page: 'main' }))} className="br-press mt-1 rounded-fu-md p-1.5 text-fu-muted hover:bg-fu-hover hover:text-fu-ink">
          <Icon name="arrow-left" size={18} />
        </button>
        <div className="min-w-0">
          <div className="text-[12px] text-fu-muted">{name}</div>
          <div className="text-[20px] font-bold leading-7 text-fu-ink">{view.page === 'days' ? 'ให้วันใช้เพิ่ม' : 'สลิปและใบเสร็จ'}</div>
          {data && view.page === 'days' && (
            <div className="text-[13px] text-fu-muted">
              {STATE_TH[data.access.state]} · {data.access.until > Date.now() ? `เหลือ ${Math.ceil((data.access.until - Date.now()) / DAY)} วัน` : 'หมดสิทธิ์แล้ว'}
            </div>
          )}
          {view.page === 'slip' && (
            <div className="text-[13px] text-fu-muted">
              คำสั่งซื้อ <span className="font-fu-mono">{view.pass.id}</span> · {PLAN_TH[view.pass.plan] ?? view.pass.plan} {formatTHB(view.pass.amount)}
            </div>
          )}
        </div>
      </div>
    )

  return (
    <>
      <div className="br-scrim fixed inset-0 z-30 bg-fu-scrim" onClick={close} aria-hidden />
      <aside role="dialog" aria-label={name || 'ผู้เรียน'} className="br-panel fixed inset-y-2 right-2 z-40 flex w-[min(680px,calc(100vw-16px))] flex-col overflow-hidden rounded-fu-xl border border-fu-line bg-fu-surface shadow-fu-overlay">
        <header className="flex items-start justify-between gap-3 border-b border-fu-line px-5 py-4">
          {head}
          <Link href={closeHref} scroll={false} aria-label="ปิด" className="br-press rounded-fu-md p-1.5 text-fu-muted hover:bg-fu-hover hover:text-fu-ink">
            <Icon name="x" size={18} />
          </Link>
        </header>
        <div key={view.page} className="br-page flex-1 overflow-y-auto px-5 py-5">
          {msg && (
            <div className="mb-4">
              <Notice tone={msg.tone}>{msg.text}</Notice>
            </div>
          )}
          {error && <Notice tone="negative">{error}</Notice>}
          {!data && !error && <p className="text-[14px] text-fu-muted">กำลังโหลด…</p>}
          {data && view.page === 'main' && (
            <Main
              d={data}
              pending={pending}
              onSlip={(pass) => (setMsg(null), setView({ page: 'slip', pass }))}
              onDays={() => (setMsg(null), setView({ page: 'days' }))}
              onSignOut={() => setConfirm('signout')}
              onDelete={() => setConfirm('delete')}
              onNote={(body, done) =>
                start(async () => {
                  try {
                    const r = await addLearnerNote({ id, body })
                    if (!r.ok) return setMsg({ tone: 'negative', text: r.error ?? 'บันทึกไม่สำเร็จ' })
                    done()
                    await reload()
                  } catch {
                    setMsg({ tone: 'negative', text: OFFLINE })
                  }
                })
              }
            />
          )}
          {data && view.page === 'slip' && <Slip d={data} pass={view.pass} />}
          {data && view.page === 'days' && (
            <Days
              d={data}
              pending={pending}
              onCancel={() => setView({ page: 'main' })}
              onSave={(input) =>
                start(async () => {
                  try {
                    const r = await grantDays({ id, ...input })
                    if (!r.ok || !r.data) return setMsg({ tone: 'negative', text: r.error ?? 'ไม่สำเร็จ' })
                    setMsg({ tone: 'positive', text: `เพิ่ม ${input.days} วันแล้ว ใช้ได้ถึง ${formatDay(r.data.until)}${input.message ? (r.data.mailed ? ' ส่งอีเมลแล้ว' : ' (ส่งอีเมลไม่ได้)') : ''}` })
                    setView({ page: 'main' })
                    await reload()
                    router.refresh()
                  } catch {
                    setMsg({ tone: 'negative', text: OFFLINE })
                  }
                })
              }
            />
          )}
        </div>
      </aside>
      <Dialog
        open={confirm === 'signout'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="ออกจากทุกเครื่อง?"
        description={`${name} ต้องเข้าสู่ระบบใหม่ทุกเครื่อง ข้อมูลการเรียนยังอยู่ครบ`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>ยกเลิก</Button>
            <Button
              disabled={pending}
              onClick={() =>
                start(async () => {
                  try {
                    const r = await signOutLearner(id)
                    setConfirm(null)
                    setMsg(r.ok ? { tone: 'positive', text: 'ออกจากทุกเครื่องแล้ว' } : { tone: 'negative', text: r.error ?? 'ไม่สำเร็จ' })
                    await reload()
                    router.refresh()
                  } catch {
                    setConfirm(null)
                    setMsg({ tone: 'negative', text: OFFLINE })
                  }
                })
              }
            >
              ออกจากทุกเครื่อง
            </Button>
          </>
        }
      />
      <Dialog
        open={confirm === 'delete'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="ลบบัญชีนี้?"
        description="ลบบัญชี ประวัติการเรียน คำสั่งซื้อ และรูปสลิปถาวร กู้คืนไม่ได้ ยอดขายยังนับในรายงานโดยไม่มีชื่อผู้เรียน"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>ยกเลิก</Button>
            <Button
              variant="danger"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  try {
                    const r = await deleteLearner(id)
                    setConfirm(null)
                    if (!r.ok) return setMsg({ tone: 'negative', text: r.error ?? 'ไม่สำเร็จ' })
                    router.push(closeHref, { scroll: false })
                    router.refresh()
                  } catch {
                    setConfirm(null)
                    setMsg({ tone: 'negative', text: OFFLINE })
                  }
                })
              }
            >
              ลบบัญชีถาวร
            </Button>
          </>
        }
      />
    </>
  )
}

function Main({
  d,
  pending,
  onSlip,
  onDays,
  onSignOut,
  onDelete,
  onNote,
}: {
  d: LearnerDetail
  pending: boolean
  onSlip: (p: LearnerPass) => void
  onDays: () => void
  onSignOut: () => void
  onDelete: () => void
  onNote: (body: string, done: () => void) => void
}) {
  const [note, setNote] = useState('')
  const now = Date.now()
  const live = d.devices.filter((x) => x.active).length
  const providers = d.providers.map((p) => (p === 'email' ? 'อีเมล + รหัสผ่าน' : PROVIDER_TH[p] ?? p)).join(', ') || '–'
  const info: [string, ReactNode][] = [
    ['Username', d.username ? <span className="font-fu-mono">{d.username}</span> : <span className="text-fu-muted">ยังไม่ตั้ง</span>],
    ['อีเมล', d.email ?? <span className="text-fu-muted">ไม่มี (บัญชี {PROVIDER_TH[d.providers[0] ?? ''] ?? '–'})</span>],
    ...(d.payEmail ? ([['อีเมลชำระเงิน', <span key="pay">{d.payEmail} <span className="text-fu-muted">(ยังไม่ยืนยัน)</span></span>]] as [string, ReactNode][]) : []),
    ['เข้าระบบด้วย', providers],
    ['รหัสผ่าน', d.password ? (d.password.set ? `ตั้งแล้ว · เปลี่ยนล่าสุด ${formatDay(d.password.changedAt)}` : 'ยังไม่ตั้ง') : 'ไม่ใช้รหัสผ่าน'],
    ['วันเกิด', d.profile?.birthday ? formatDay(d.profile.birthday) : '–'],
    ['วิชาเอก', (d.profile?.majorId && kruMajor(d.profile.majorId)?.title) || '–'],
  ]
  const money = d.passes.map((p) => [
    <span key="d" className="tabular-nums">{formatDay(p.createdAt)}</span>,
    <div key="w" className="leading-5">
      <div className="text-fu-ink">{passLabel(p)}</div>
      <div className="text-[12px] text-fu-muted">
        {formatDay(p.startsAt)} ถึง {formatDay(p.expiresAt)}
        {p.refunded ? ' · คืนเงินแล้ว' : ''}
      </div>
    </div>,
    <span key="a" className="tabular-nums">{formatTHB(p.amount)}</span>,
    p.plan !== 'grant' ? (
      <Button key="b" size="sm" variant="secondary" onClick={() => onSlip(p)}>
        {p.id.startsWith('pp_') || p.hasSlip ? 'ดูสลิป' : 'ใบเสร็จ'}
      </Button>
    ) : (
      <span key="b" />
    ),
  ])
  if (d.promo)
    money.push([
      <span key="d" className="tabular-nums">{formatDay(d.promo.claimed_at)}</span>,
      <div key="w" className="leading-5">
        <div className="text-fu-ink">{d.promo.kind === 'promo' ? 'โปรเปิดตัว' : 'ทดลองฟรี'}</div>
        <div className="text-[12px] text-fu-muted">ถึง {formatDay(d.promo.expires_at)}</div>
      </div>,
      <span key="a" className="tabular-nums">{formatTHB(0)}</span>,
      <span key="b" />,
    ])
  for (const o of d.orders.filter((o) => o.status !== 'paid'))
    money.push([
      <span key="d" className="tabular-nums">{formatDay(o.createdAt)}</span>,
      <div key="w" className="leading-5">
        <div className="text-fu-ink">
          {PLAN_TH[o.plan] ?? o.plan} · พร้อมเพย์ <Pill tone={o.status === 'review' ? 'warning' : 'negative'}>{ORDER_TH[o.status] ?? o.status}</Pill>
        </div>
        <div className="text-[12px] text-fu-muted">
          <span className="font-fu-mono">{o.id}</span>
          {o.reason ? ` · ${REASON_TH[o.reason] ?? o.reason}` : ''}
        </div>
      </div>,
      <span key="a" className="tabular-nums">{formatTHB(o.amount)}</span>,
      o.status === 'review' ? (
        <Link key="b" href={`/payments?open=${o.id}`} className="br-press inline-flex h-8 items-center rounded-fu-md border border-fu-line-strong px-3 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">
          ไปตรวจ
        </Link>
      ) : (
        <span key="b" />
      ),
    ])

  return (
    <>
      <Section title="ข้อมูล">
        <Box className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 p-4 text-[14px] sm:grid-cols-[auto_1fr_auto_1fr]">
          {info.map(([k, v]) => (
            <div key={k} className="contents">
              <span className="text-fu-muted">{k}</span>
              <span className="min-w-0 break-words text-fu-ink">{v}</span>
            </div>
          ))}
        </Box>
      </Section>

      <Section title="สิทธิ์และการจ่ายเงิน">
        <Box className="px-4 py-3">
          <div className="text-[15px] font-bold text-fu-ink">
            {d.access.state === 'expired' ? `หมดสิทธิ์ ${formatDay(d.access.until)}` : `${STATE_TH[d.access.state]} ถึง ${formatDay(d.access.until)}`}
          </div>
          {d.access.until > now && <div className="text-[13px] text-fu-muted">เหลือ {Math.ceil((d.access.until - now) / DAY)} วัน</div>}
        </Box>
        {money.length > 0 && (
          <div className="mt-2">
            <MiniTable head={['วันที่', 'รายการ', 'จำนวนเงิน', '']} rows={money} align={['left', 'left', 'right', 'right']} />
          </div>
        )}
      </Section>

      <Section title="เครื่องที่เคยเข้าระบบ" aside={`ใช้พร้อมกันได้ ${d.maxDevices} เครื่อง · ตอนนี้ ${live}`}>
        {d.devices.length ? (
          <MiniTable
            head={['เครื่อง', 'เข้าครั้งแรก', 'ใช้ล่าสุด', 'สถานะ']}
            rows={d.devices.map((x) => [
              <div key="d" className="leading-5">
                <div className="text-fu-ink">{x.device}</div>
                {x.city && <div className="text-[12px] text-fu-muted">{x.city}</div>}
              </div>,
              <span key="f" className="tabular-nums">{formatDay(x.firstAt)}</span>,
              <span key="l" className="tabular-nums">{formatRecent(x.lastAt)}</span>,
              x.active ? (
                <Pill key="s" tone="positive">ใช้อยู่</Pill>
              ) : (
                <Pill key="s" tone="neutral">{x.endedBy === 'limit' ? 'ถูกออกเพราะเกินจำนวนเครื่อง' : x.endedBy === 'team' ? 'ทีมให้ออกจากระบบ' : 'ออกจากระบบแล้ว'}</Pill>
              ),
            ])}
          />
        ) : (
          <p className="text-[14px] text-fu-muted">ยังไม่มีประวัติการเข้าระบบ</p>
        )}
      </Section>

      <Section title="จัดการบัญชี">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" leading={<Icon name="plus" size={15} />} onClick={onDays} disabled={pending}>
            ให้วันใช้เพิ่ม
          </Button>
          <Button variant="secondary" onClick={onSignOut} disabled={pending || live === 0}>
            ออกจากทุกเครื่อง
          </Button>
          <Button variant="danger" className="ml-auto" onClick={onDelete} disabled={pending}>
            ลบบัญชี
          </Button>
        </div>
      </Section>

      <Section title="บันทึกของทีม">
        <ul className="br-rows flex flex-col gap-3">
          {d.notes.map((n) => (
            <li key={n.id} className="flex gap-2.5">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-fu-accent text-[11px] font-bold text-white">{n.author.slice(0, 1).toUpperCase()}</span>
              <div className="min-w-0 leading-5">
                <div className="whitespace-pre-wrap text-[14px] text-fu-ink">{n.body}</div>
                <div className="text-[12px] text-fu-muted">
                  {n.author} · {formatDate(n.created_at)}
                </div>
              </div>
            </li>
          ))}
        </ul>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (note.trim()) onNote(note, () => setNote(''))
          }}
        >
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            placeholder="เพิ่มบันทึก…"
            aria-label="เพิ่มบันทึก"
            className="h-9 min-w-0 flex-1 rounded-fu-md border border-fu-line-strong bg-fu-surface px-3 text-[14px] text-fu-ink outline-none focus:border-fu-series-2"
          />
          <Button type="submit" variant="secondary" disabled={pending || !note.trim()}>
            บันทึก
          </Button>
        </form>
      </Section>

      <Section title="ประวัติการเรียน" aside={d.learning.length ? `${d.learning.length} รายการล่าสุด` : undefined}>
        {d.learning.length ? (
          <MiniTable
            head={['วันที่', 'ทำอะไร', 'ผล']}
            align={['left', 'left', 'right']}
            rows={d.learning.map((a) => [
              <span key="d" className="whitespace-nowrap tabular-nums">{formatDate(a.at)}</span>,
              <span key="w">{`${KIND_TH[a.kind] ?? a.kind} · ${a.title ?? a.refId}`}</span>,
              <span key="r" className="whitespace-nowrap tabular-nums">{a.kind === 'quiz' ? `ลองทำ ${a.correct}/${a.total}` : `${a.pct}% · ${a.correct}/${a.total}`}</span>,
            ])}
          />
        ) : (
          <p className="text-[14px] text-fu-muted">ยังไม่ได้ทำแบบฝึก</p>
        )}
      </Section>
    </>
  )
}

function Days({ d, pending, onCancel, onSave }: { d: LearnerDetail; pending: boolean; onCancel: () => void; onSave: (i: { days: number; reason: string; message: string }) => void }) {
  const [days, setDays] = useState(7)
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState('')
  const from = Math.max(Date.now(), d.access.until)
  const ok = Number.isInteger(days) && days >= 1 && days <= 366 && reason.trim().length > 0
  const label = (t: string, hint: string) => (
    <span className="mb-1.5 flex items-baseline gap-2">
      <b className="text-[14px] text-fu-ink">{t}</b>
      <span className="text-[12px] text-fu-muted">{hint}</span>
    </span>
  )
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (ok) onSave({ days, reason, message })
      }}
    >
      <label>
        {label('จำนวนวัน', 'นับต่อจากวันหมดอายุเดิม')}
        <span className="flex items-center gap-2">
          <input type="number" min={1} max={366} value={days} onChange={(e) => setDays(Math.floor(Number(e.target.value)))} className="h-9 w-24 rounded-fu-md border border-fu-line-strong px-3 text-right text-[14px] tabular-nums outline-none focus:border-fu-series-2" />
          วัน
        </span>
      </label>
      <label>
        {label('เหตุผล', 'ทีมเห็นเท่านั้น')}
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required className="h-9 w-full rounded-fu-md border border-fu-line-strong px-3 text-[14px] outline-none focus:border-fu-series-2" />
      </label>
      <label>
        {label('ข้อความถึงผู้เรียน', d.email ? 'ส่งทางอีเมล' : 'บัญชีนี้ไม่มีอีเมล ข้อความจะเก็บไว้กับทีม')}
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={600} rows={3} className="w-full rounded-fu-md border border-fu-line-strong px-3 py-2 text-[14px] outline-none focus:border-fu-series-2" />
      </label>
      <Section title="หลังบันทึก">
        <Box className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 p-4 text-[14px]">
          <span className="text-fu-muted">หมดอายุเดิม</span>
          <span className="tabular-nums">{formatDay(d.access.until)}</span>
          <span className="text-fu-muted">เพิ่ม</span>
          <span>{days || 0} วัน</span>
          <span className="text-fu-muted">หมดอายุใหม่</span>
          <span>
            <b className="tabular-nums">{formatDay(from + (days || 0) * DAY)}</b> · ผู้เรียนเห็นทันที
          </span>
        </Box>
      </Section>
      {d.grants.length > 0 && (
        <Section title="เคยให้วันใช้เพิ่ม">
          <MiniTable
            head={['วันที่', 'จำนวน', 'เหตุผล', 'โดย']}
            rows={d.grants.map((g) => [
              <span key="d" className="whitespace-nowrap tabular-nums">{formatDate(g.created_at)}</span>,
              `${g.days} วัน`,
              g.reason,
              g.author,
            ])}
          />
        </Section>
      )}
      <div className="sticky bottom-0 -mx-5 -mb-5 mt-2 flex justify-end gap-2 border-t border-fu-line bg-fu-surface px-5 py-3">
        <Button type="button" variant="secondary" onClick={onCancel}>
          ยกเลิก
        </Button>
        <Button type="submit" disabled={pending || !ok}>
          ให้วันใช้เพิ่ม
        </Button>
      </div>
    </form>
  )
}

function Slip({ d, pass }: { d: LearnerDetail; pass: LearnerPass }) {
  const order = d.orders.find((o) => o.id === pass.id)
  const pp = pass.id.startsWith('pp_')
  const src = pp ? (order?.hasSlip ? `/api/promptpay-slip/${pass.id}` : null) : pass.hasSlip ? `/api/pass-slip/${pass.id}` : null
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {(pp || src) && (
          <Section title="สลิป">
            {src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt="สลิปการโอน" className="w-full rounded-fu-lg border border-fu-line" />
            ) : (
              <Box className="p-4 text-[14px] text-fu-muted">ลบรูปสลิปแล้วหลังตรวจผ่าน ตามนโยบายข้อมูลส่วนบุคคล</Box>
            )}
          </Section>
        )}
        <Section title="ใบเสร็จ">
          <Box className="p-5 text-[13px] leading-5 text-fu-ink">
            <div className="flex items-start justify-between">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={LOGO_COLOR} alt="BeeReady" className="h-6 w-auto" />
              <div className="text-right">
                <div className="text-[16px] font-bold">ใบเสร็จรับเงิน</div>
                <div className="text-fu-muted">Receipt</div>
              </div>
            </div>
            <p className="mt-3 text-fu-muted">
              บริษัท ฟอร์มูล่า แอล จำกัด (FORMULA L CO., LTD.)
              <br />
              88 หมู่ 7 ถ.สุรินทร์-ช่องจอม ต.กังแอน อ.ปราสาท จ.สุรินทร์ 32140
              <br />
              เลขประจำตัวผู้เสียภาษี 0325569001601
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 border-t-[1.5px] border-fu-ink pt-3">
              <div>
                <div className="text-fu-muted">เลขที่ใบเสร็จ</div>
                <div className="font-fu-mono">{pass.receiptNo}</div>
                <div className="mt-1 text-fu-muted">วันที่ชำระ</div>
                <div>{formatDay(pass.createdAt)}</div>
              </div>
              <div>
                <div className="text-fu-muted">ลูกค้า</div>
                <div>{d.username ?? '–'}</div>
                {d.email && (
                  <>
                    <div className="mt-1 text-fu-muted">อีเมล</div>
                    <div className="break-all">{d.email}</div>
                  </>
                )}
              </div>
            </div>
            <div className="mt-3 flex justify-between border-y border-fu-line py-2">
              <span>แพ็กเกจ{PLAN_TH[pass.plan] ?? pass.plan} BeeReady</span>
              <span className="tabular-nums">
                {formatDay(pass.startsAt)} – {formatDay(pass.expiresAt)}
              </span>
            </div>
            <div className="mt-2 flex justify-end gap-6 text-[15px] font-bold">
              <span>รวมทั้งสิ้น</span>
              <span className="tabular-nums">{formatTHB(pass.amount)}</span>
            </div>
            <div className="mt-3 flex items-center justify-between">
              <span>ชำระด้วย {paidWith(pass)}</span>
              <span className="-rotate-3 rounded-[8px] border-[1.5px] border-fu-positive-text px-2 py-0.5 font-bold text-fu-positive-text">{pass.refunded ? 'คืนเงินแล้ว' : '✓ ชำระแล้ว'}</span>
            </div>
          </Box>
        </Section>
      </div>
      {order && (
        <Section title="ผลตรวจ">
          <Box className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 p-4 text-[14px]">
            <span className="text-fu-muted">สถานะ</span>
            <span>
              <Pill tone={order.status === 'paid' ? 'positive' : order.status === 'review' ? 'warning' : 'negative'}>{ORDER_TH[order.status] ?? order.status}</Pill>
            </span>
            <span className="text-fu-muted">ยอดในสลิป</span>
            <span className="tabular-nums">
              {order.slipAmount !== null ? formatTHB(order.slipAmount) : '–'}
              {order.slipAmount !== null && (order.slipAmount === order.amount ? ' · ตรงกับคำสั่งซื้อ' : ` · คำสั่งซื้อ ${formatTHB(order.amount)}`)}
            </span>
            <span className="text-fu-muted">ตรวจเมื่อ</span>
            <span className="tabular-nums">{formatDate(order.checkedAt)}</span>
            <span className="text-fu-muted">ให้สิทธิ์</span>
            <span className="tabular-nums">
              {PLAN_TH[pass.plan] ?? pass.plan} {formatDay(pass.startsAt)} ถึง {formatDay(pass.expiresAt)}
            </span>
          </Box>
        </Section>
      )}
    </>
  )
}
