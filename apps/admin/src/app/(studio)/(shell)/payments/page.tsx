import { orderRef } from '@beeready/shared'
import dynamic from 'next/dynamic.js'
import Link from 'next/link.js'

import { isValidOrderId } from '@/lib/promptpay-queue'
import { isSlipDetail, isSlipQueue } from '@/lib/slips'
import { isSlipTab, SLIP_REASON_TH, slipGap, type SlipDetail, type SlipQueue, type SlipRow, type SlipTab } from '@/lib/slips-labels'
import { isPassSlipList, type PassSlipList } from '@/lib/pass-slips'
import { getAdminWorkerEnv, workerAdmin, type WorkerAdminResult } from '@/lib/worker-admin'
import { requireStaff } from '@/studio/server'
import { Card, Notice, PageHeader, StatCard, Table } from '@/studio/components/page'
import { PLAN_TH } from '@/studio/labels'
import { formatDate, formatTHB } from '@/studio/questions'
import { Icon } from '@/studio/ui/icons'

const SlipPanel = dynamic(() => import('@/studio/components/slip-panel').then((m) => m.SlipPanel))

export const metadata = { title: 'ตรวจสลิป' }

type SP = { tab: string; days: string; plan: string; reason: string; q: string; open: string }
const one = (v: string | string[] | undefined) => [v].flat()[0] ?? ''
const HOUR = 3_600_000

const TAB: Record<SlipTab, { label: string; note: string; tone: 'warning' | 'negative' | 'positive' | 'accent' | 'neutral'; rule: string }> = {
  review: { label: 'รอตรวจ', note: 'ระบบตรวจเองไม่ได้', tone: 'warning', rule: 'ระบบอ่านสลิปไม่ได้ หรือสลิปผิดปกติ ดูด้วยตาแล้วตัดสิน' },
  mismatch: { label: 'ยอดไม่ตรง', note: 'รอลูกค้าทาง LINE', tone: 'negative', rule: 'ลูกค้าได้รับข้อความให้ติดต่อ LINE OA แล้ว ลูกค้าโอนเพิ่ม หรือเราคืนเงิน' },
  auto: { label: 'ผ่านอัตโนมัติ', note: 'ในช่วงที่เลือก', tone: 'positive', rule: 'ระบบตรวจสลิปผ่านและให้สิทธิ์เอง สลิปถูกลบหลังผ่านตาม PDPA' },
  team: { label: 'ทีมอนุมัติ', note: 'ในช่วงที่เลือก', tone: 'accent', rule: 'ทีมดูสลิปแล้วอนุมัติ หรือจัดการยอดไม่ตรงจนให้สิทธิ์' },
  closed: { label: 'ไม่ผ่าน · คืนเงิน', note: 'ในช่วงที่เลือก', tone: 'neutral', rule: 'ไม่ใช่สลิป ชำระไม่สำเร็จ หรือคืนเงินแล้ว ลูกค้าเห็นเหตุผลในแอป' },
}
const OPEN_TABS: SlipTab[] = ['review', 'mismatch']

function waited(ms: number) {
  const h = Math.floor(ms / HOUR)
  const m = Math.floor((ms % HOUR) / 60_000)
  return h ? { value: h, unit: `ชม. ${m} นาที` } : { value: m, unit: 'นาที' }
}

function lastCell(tab: SlipTab, r: SlipRow) {
  if (tab === 'review') return SLIP_REASON_TH[r.reason ?? 'unreadable'] ?? 'รอตรวจ'
  if (tab === 'mismatch') {
    const gap = slipGap(r)
    if (r.status === 'paid') return <span className="text-fu-warning-text">ให้สิทธิ์แล้ว · รอคืน {formatTHB(gap).replace(' THB', '')}</span>
    return <span className="text-fu-negative-text">{gap < 0 ? `ขาด ${formatTHB(-gap).replace(' THB', '')}` : `เกิน ${formatTHB(gap).replace(' THB', '')}`}</span>
  }
  if (tab === 'auto') return formatDate(r.paidAt ?? r.checkedAt)
  if (tab === 'team') return r.decidedBy ?? '–'
  return SLIP_REASON_TH[r.reason ?? ''] ?? 'ไม่ผ่าน'
}
const LAST_HEAD: Record<SlipTab, string> = { review: 'ระบบส่งมาเพราะ', mismatch: 'ส่วนต่าง', auto: 'ผ่านเมื่อ', team: 'อนุมัติโดย', closed: 'เหตุผล' }

/** The PromptPay slip queue in five tabs; one order opens in the side panel (L, 2026-12-21). */
export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaff('admin')
  const raw = await searchParams
  const sp: SP = { tab: one(raw.tab), days: one(raw.days), plan: one(raw.plan), reason: one(raw.reason), q: one(raw.q).trim(), open: one(raw.open) }
  const saved = sp.tab === 'saved'
  const tab: SlipTab = isSlipTab(sp.tab) ? sp.tab : 'review'
  const days = ['7', '30', '90', 'all'].includes(sp.days) ? sp.days : '30'
  const workerEnv = await getAdminWorkerEnv()
  const operator = staff.user.email ?? undefined
  const openId = sp.open && isValidOrderId(sp.open) ? sp.open : ''
  const [res, kept, detail]: [
    WorkerAdminResult<SlipQueue> | null,
    WorkerAdminResult<PassSlipList> | null,
    WorkerAdminResult<SlipDetail> | null,
  ] = await Promise.all([
    saved ? Promise.resolve(null) : workerAdmin<SlipQueue>(workerEnv, `slips?tab=${tab}&days=${days}`, isSlipQueue, { scope: 'slips', operator }),
    saved ? workerAdmin<PassSlipList>(workerEnv, `pass-slips?days=${days}`, isPassSlipList, { scope: 'slips', operator }) : Promise.resolve(null),
    openId ? workerAdmin<SlipDetail>(workerEnv, `slips/${openId}`, isSlipDetail, { scope: 'slips', operator }) : Promise.resolve(null),
  ])
  const keptData: PassSlipList | null = kept?.state === 'ok' ? kept.data : null
  const data: SlipQueue | null = res?.state === 'ok' ? res.data : null
  const activeRes = saved ? kept : res
  const href = (patch: Partial<SP>) => {
    const next = { ...sp, tab: saved ? 'saved' : tab === 'review' ? '' : tab, days: days === '30' ? '' : days, ...patch }
    const p = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][])
    const s = p.toString()
    return s ? `/payments?${s}` : '/payments'
  }
  const q = sp.q.toLowerCase()
  const rows = (data?.rows ?? []).filter(
    (r) =>
      (!sp.plan || r.plan === sp.plan) &&
      (!sp.reason || r.reason === sp.reason) &&
      (!q || [r.id, r.username, r.email, r.userId].some((v) => v?.toLowerCase().includes(q))),
  )
  const keptRows = (keptData?.rows ?? []).filter(
    (r) => (!sp.plan || r.plan === sp.plan) && (!q || [r.id, r.receiptNo, r.username, r.email, r.payEmail, r.userId].some((v) => v?.toLowerCase().includes(q))),
  )
  const reasons = [...new Set((data?.rows ?? []).map((r) => r.reason).filter((x): x is string => !!x))]
  const m = data?.month
  const waitMs = data?.oldestWaitingAt ? Math.max(0, Date.now() - data.oldestWaitingAt) : 0
  const wait = data?.oldestWaitingAt ? waited(waitMs) : null
  const meta = TAB[tab]

  return (
    <>
      <PageHeader icon="receipt" title="ตรวจสลิป" description="ระบบตรวจสลิปพร้อมเพย์ให้ก่อน ยอดไม่ตรงหรือสลิปที่ตรวจเองไม่ได้จะรอคุณที่นี่" />
      {activeRes?.state === 'off' && <div className="mb-4"><Notice tone="warning">ยังไม่ได้เชื่อมแอดมินกับแอป ตั้งค่า SETTINGS_PUSH_URL และ SETTINGS_WRITE_TOKEN</Notice></div>}
      {saved && kept?.state === 'error' && <div className="mb-4"><Notice tone="negative">โหลดสลิปที่เก็บไว้ไม่ได้: {kept.message}</Notice></div>}
      {!saved && res?.state === 'error' && <div className="mb-4"><Notice tone="negative">โหลดสลิปไม่ได้: {res.message}</Notice></div>}

      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-fu-xl border border-fu-line bg-fu-surface px-5 py-4">
          <div className="text-[14px] text-fu-muted">ยอดพร้อมเพย์เดือนนี้</div>
          <div className="flex items-baseline gap-1.5">
            <b className="text-[28px] font-bold leading-9 tabular-nums text-fu-ink">{m ? m.total.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '–'}</b>
            <span className="text-fu-muted">THB</span>
            {m && <span className="ml-1 text-[14px] text-fu-muted">{m.orders.toLocaleString('en-US')} รายการ</span>}
          </div>
          {m && (
            <div className="mt-1 text-[13px] text-fu-muted">
              ผ่านอัตโนมัติ {m.auto} · ทีมอนุมัติ {m.team} · ไม่ผ่านหรือคืนเงิน {m.closed}
            </div>
          )}
        </div>
        <div className="rounded-fu-xl border border-fu-line bg-fu-surface px-5 py-4">
          <div className="text-[14px] text-fu-muted">รอนานสุด</div>
          <div className="flex items-baseline gap-1.5">
            <b className={`text-[28px] font-bold leading-9 tabular-nums ${wait && waitMs > 12 * HOUR ? 'text-fu-negative-text' : 'text-fu-ink'}`}>{wait ? wait.value : 0}</b>
            <span className="text-fu-muted">{wait ? wait.unit : 'ไม่มีรายการรอ'}</span>
          </div>
          <div className="mt-1 text-[13px] text-fu-muted">{data?.oldestWaitingAt ? `ส่งเมื่อ ${formatDate(data.oldestWaitingAt)} · ควรจัดการภายใน 12 ชม.` : 'ควรจัดการภายใน 12 ชม.'}</div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {(Object.keys(TAB) as SlipTab[]).map((t) => (
          <Link key={t} href={href({ tab: t === 'review' ? '' : t, plan: '', reason: '', q: '', open: '' })} className="br-press block rounded-fu-xl">
            <StatCard label={TAB[t].label} value={data?.counts[t] ?? '–'} unit="รายการ" note={OPEN_TABS.includes(t) ? TAB[t].note : days === 'all' ? 'ทั้งหมด' : `${days} วัน`} tone={TAB[t].tone} on={!saved && tab === t} />
          </Link>
        ))}
        <Link href={href({ tab: 'saved', plan: '', reason: '', q: '', open: '' })} className="br-press block rounded-fu-xl">
          <StatCard label="สลิปที่เก็บไว้" value={keptData?.count ?? '–'} unit="รายการ" note={days === 'all' ? 'ทั้งหมด' : `${days} วัน`} tone="neutral" on={saved} />
        </Link>
      </div>

      <Card title={saved ? 'สลิปที่เก็บไว้' : meta.label} count={saved ? (keptData ? `${keptRows.length} จาก ${keptData.count}` : undefined) : data ? `${rows.length} จาก ${data.counts[tab]}` : undefined} description={saved ? 'Stripe ยืนยันเงินแล้ว ลูกค้าแนบสลิปไว้เป็นหลักฐาน ไม่ต้องตรวจ' : meta.rule} className="mt-4" flush>
        <form method="get" className="flex flex-wrap items-center gap-2 px-5 pb-4">
          {(saved || tab !== 'review') && <input type="hidden" name="tab" value={saved ? 'saved' : tab} />}
          {(saved || !OPEN_TABS.includes(tab)) && (
            <div className="flex h-9 overflow-hidden rounded-fu-md border border-fu-line-strong text-[14px]" role="group" aria-label="ช่วงเวลา">
              {(['7', '30', '90', 'all'] as const).map((d) => (
                <Link key={d} href={href({ days: d === '30' ? '' : d, open: '' })} className={`flex items-center px-3 ${d !== '7' ? 'border-l border-fu-line-strong' : ''} ${days === d ? 'bg-fu-selected font-medium text-fu-ink' : 'text-fu-muted hover:bg-fu-hover'}`}>
                  {d === 'all' ? 'ทั้งหมด' : `${d} วัน`}
                </Link>
              ))}
              {days !== '30' && <input type="hidden" name="days" value={days} />}
            </div>
          )}
          <select name="plan" defaultValue={sp.plan} aria-label="แผน" className="h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 text-[14px] text-fu-ink">
            <option value="">แผน: ทั้งหมด</option>
            {Object.entries(PLAN_TH).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          {!saved && (tab === 'review' || tab === 'closed') && reasons.length > 1 && (
            <select name="reason" defaultValue={sp.reason} aria-label="เหตุผล" className="h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 text-[14px] text-fu-ink">
              <option value="">เหตุผล: ทั้งหมด</option>
              {reasons.map((k) => (
                <option key={k} value={k}>{SLIP_REASON_TH[k] ?? k}</option>
              ))}
            </select>
          )}
          <label className="flex h-9 min-w-64 flex-1 items-center gap-2 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 focus-within:border-fu-series-2">
            <Icon name="search" size={16} className="text-fu-muted" />
            <input name="q" defaultValue={sp.q} placeholder={saved ? 'ค้นหา username อีเมล หรือเลขที่ใบเสร็จ' : 'ค้นหา username อีเมล หรือเลขคำสั่งซื้อ'} aria-label="ค้นหา" className="w-full bg-transparent text-[14px] text-fu-ink outline-none placeholder:text-fu-faint" />
          </label>
          <button className="br-press h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-4 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">ค้นหา</button>
        </form>
        {saved ? (
          <Table
            bare
            head={['ส่งเมื่อ', 'ผู้เรียน', 'เลขที่ใบเสร็จ', 'แผน', 'ยอดที่จ่าย', '']}
            empty={keptData && !keptRows.length ? <p className="border-t border-fu-line px-5 py-8 text-center text-[14px] text-fu-muted">ไม่มีรายการ</p> : undefined}
          >
            {keptRows.map((r) => {
              const [day, time] = formatDate(r.sentAt).split(' · ')
              return (
                <tr key={r.id}>
                  <td className="tabular-nums leading-5">
                    <div>{day}</div>
                    <div className="text-[12px] text-fu-muted">{time}</div>
                  </td>
                  <td className="leading-5">
                    <div className="font-medium text-fu-ink">{r.username ?? <span className="text-fu-muted">ยังไม่ตั้ง username</span>}</div>
                    <div className="truncate text-[12px] text-fu-muted">{r.email ?? r.payEmail ?? '–'}</div>
                  </td>
                  <td className="font-fu-mono text-[13px]">{r.receiptNo}</td>
                  <td>{PLAN_TH[r.plan] ?? r.plan}</td>
                  <td className="tabular-nums">
                    {formatTHB(r.amount)}
                    {r.refunded && <div className="text-[12px] text-fu-muted">คืนเงินแล้ว</div>}
                  </td>
                  <td>
                    <div className="flex justify-end gap-2">
                      <a href={`/api/pass-slip/${r.id}`} target="_blank" rel="noreferrer" className="br-press inline-flex h-8 items-center rounded-fu-md border border-fu-line-strong px-3 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">
                        ดูสลิป
                      </a>
                      <a href={`/api/pass-slip/${r.id}?name=${r.receiptNo}`} className="br-press inline-flex h-8 items-center rounded-fu-md border border-fu-line-strong px-3 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">
                        ดาวน์โหลด
                      </a>
                    </div>
                  </td>
                </tr>
              )
            })}
          </Table>
        ) : (
        <Table
          bare
          head={['ส่งเมื่อ', 'ผู้เรียน', 'คำสั่งซื้อ', 'แผน', 'ต้องจ่าย', 'ในสลิป', LAST_HEAD[tab], '']}
          empty={data && !rows.length ? <p className="border-t border-fu-line px-5 py-8 text-center text-[14px] text-fu-muted">ไม่มีรายการ</p> : undefined}
        >
          {rows.map((r) => {
            const [day, time] = formatDate(r.checkedAt ?? r.createdAt).split(' · ')
            return (
              <tr key={r.id} className={sp.open === r.id ? 'br-hl' : undefined}>
                <td className="tabular-nums leading-5">
                  <div>{day}</div>
                  <div className="text-[12px] text-fu-muted">{time}</div>
                </td>
                <td className="leading-5">
                  <div className="font-medium text-fu-ink">{r.username ?? <span className="text-fu-muted">ยังไม่ตั้ง username</span>}</div>
                  <div className="truncate text-[12px] text-fu-muted">{r.email ?? '–'}</div>
                </td>
                <td className="font-fu-mono text-[13px]">{orderRef(r.id)}</td>
                <td>{PLAN_TH[r.plan] ?? r.plan}</td>
                <td className="tabular-nums">{formatTHB(r.amount)}</td>
                <td className="tabular-nums">{r.slipAmount == null ? '–' : formatTHB(r.slipAmount)}</td>
                <td>{lastCell(tab, r)}</td>
                <td className="text-right">
                  <Link href={href({ open: r.id })} scroll={false} className="br-press inline-flex h-8 items-center rounded-fu-md border border-fu-line-strong px-3 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">
                    เปิด
                  </Link>
                </td>
              </tr>
            )
          })}
        </Table>
        )}
      </Card>
      {sp.open && (
        <SlipPanel
          key={sp.open}
          id={sp.open}
          closeHref={href({ open: '' })}
          initialData={detail?.state === 'ok' ? detail.data : null}
          initialError={
            !openId
              ? 'เลขคำสั่งซื้อไม่ถูกต้อง'
              : detail?.state === 'error'
                ? detail.message
                : detail?.state === 'off'
                  ? 'ยังไม่ได้เชื่อมแอดมินกับแอป'
                  : null
          }
        />
      )}
    </>
  )
}
