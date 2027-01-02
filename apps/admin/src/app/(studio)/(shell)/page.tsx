import Link from 'next/link.js'
import { Suspense } from 'react'

import { fetchReports, type FeedReport, type FeedResult } from '@/lib/reports-feed'
import { listPromptPayReviews, type PromptPayListResult, type PromptPayReviewOrder } from '@/lib/promptpay-queue'
import { getAdminWorkerEnv, isAdminOverview, workerAdmin, type AdminOverview, type WorkerAdminResult } from '@/lib/worker-admin'
import { getQuestionStatusCounts, requireStaff } from '@/studio/server'
import { Card, Notice, PageHeader, StatCard, Tiles } from '@/studio/components/page'
import { formatDate, formatTHB } from '@/studio/questions'
import { REASON_TH, PLAN_TH } from '@/studio/labels'
import { Badge } from '@/studio/ui/badge'

export const metadata = { title: 'ภาพรวม' }

type Seg = { label: string; value: number; color: string }

/** A big number with a split bar under it (each part named in the legend). */
function BigStat({ label, value, unit, note, segs }: { label: string; value: string; unit: string; note?: string; segs: Seg[] }) {
  const total = segs.reduce((s, x) => s + x.value, 0)
  return (
    <div className="rounded-fu-xl border border-fu-line bg-fu-surface px-6 py-5">
      <div className="text-[14px] text-fu-muted">{label}</div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <b className="text-[28px] font-bold leading-9 text-fu-ink">{value}</b>
        <span className="text-fu-muted">{unit}</span>
        {note && <i className="text-[12px] not-italic text-fu-faint">{note}</i>}
      </div>
      <div className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full bg-fu-track">
        {total > 0 &&
          segs.map((s) => (
            <span key={s.label} className="h-full origin-left animate-[br-grow_.6s_cubic-bezier(.2,.7,.2,1)_both]" style={{ width: `${(s.value / total) * 100}%`, background: s.color }} />
          ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-fu-muted">
        {segs.map((s) => (
          <span key={s.label} className="flex items-center gap-1.5">
            <span className="size-2 rounded-[2px]" style={{ background: s.color }} />
            {s.label} {s.value.toLocaleString('en-US')}
          </span>
        ))}
      </div>
    </div>
  )
}

function bkkDayStart() {
  const now = Date.now() + 7 * 3_600_000
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 7 * 3_600_000
}

function StatsSkeleton() {
  return (
    <Tiles>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-[84px] animate-pulse rounded-fu-xl border border-fu-line bg-fu-surface px-5 py-4">
          <div className="h-4 w-24 rounded bg-fu-sunken" />
          <div className="mt-2 h-6 w-20 rounded bg-fu-sunken" />
        </div>
      ))}
    </Tiles>
  )
}

function BigStatSkeleton() {
  return (
    <div className="h-[132px] animate-pulse rounded-fu-xl border border-fu-line bg-fu-surface px-6 py-5">
      <div className="h-4 w-28 rounded bg-fu-sunken" />
      <div className="mt-2 h-8 w-24 rounded bg-fu-sunken" />
      <div className="mt-3 h-2 w-full rounded-full bg-fu-sunken" />
    </div>
  )
}

function CardSkeleton() {
  return (
    <div className="h-[260px] animate-pulse rounded-fu-xl border border-fu-line bg-fu-surface p-5">
      <div className="mb-4 h-5 w-36 rounded bg-fu-sunken" />
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-10 rounded-fu-md bg-fu-sunken" />
        ))}
      </div>
    </div>
  )
}

async function OverviewWorkerTiles({
  isAdmin,
  drafts,
  inReview,
  overviewPromise,
  slipsPromise,
  feedPromise,
}: {
  isAdmin: boolean
  drafts: number
  inReview: number
  overviewPromise: Promise<WorkerAdminResult<AdminOverview> | null>
  slipsPromise: Promise<PromptPayListResult | null>
  feedPromise: Promise<FeedResult>
}) {
  const [overview, slips, feed] = await Promise.all([overviewPromise, slipsPromise, feedPromise])
  const ov: AdminOverview | null = overview?.state === 'ok' ? overview.data : null
  const reports: FeedReport[] = feed.state === 'ok' ? feed.reports : []
  const dayStart = bkkDayStart()
  const reportsToday = reports.filter((r) => r.createdAt >= dayStart).length
  const orders: PromptPayReviewOrder[] = slips?.state === 'ok' ? slips.orders : []

  return (
    <>
      {isAdmin && overview?.state !== 'ok' && (
        <div className="mb-4">
          <Notice>ยังอ่านตัวเลขผู้เรียนจากแอปไม่ได้{overview?.state === 'error' ? ` (${overview.message})` : ''} ตัวเลขเนื้อหายังแสดงตามปกติ</Notice>
        </div>
      )}
      <Tiles>
        {isAdmin && <StatCard label="สลิปต้องจัดการ" value={ov?.slipsWaiting ?? orders.length} unit="รายการ" tone="warning" />}
        <StatCard label="แจ้งปัญหาข้อสอบ" value={reports.length} unit="เรื่อง" note={`ใหม่วันนี้ ${reportsToday}`} tone="warning" />
        {isAdmin ? (
          <StatCard label="ผู้ใช้ใหม่วันนี้" value={ov?.users.today ?? '–'} unit="คน" tone="accent" />
        ) : (
          <StatCard label="ข้อสอบรอตรวจ" value={inReview} unit="ข้อ" tone="accent" />
        )}
        {isAdmin ? <StatCard label="ข้อสอบฟรีวันนี้" value={ov?.freeToday ?? '–'} unit="คน" tone="honey" /> : <StatCard label="ฉบับร่าง" value={drafts} unit="ข้อ" />}
      </Tiles>
    </>
  )
}

async function AdminBigStats({ overviewPromise }: { overviewPromise: Promise<WorkerAdminResult<AdminOverview> | null> }) {
  const overview = await overviewPromise
  const ov: AdminOverview | null = overview?.state === 'ok' ? overview.data : null
  if (!ov) return null
  return (
    <>
      <BigStat
        label="ผู้ใช้ทั้งหมด"
        value={ov.users.total.toLocaleString('en-US')}
        unit="คน"
        note={`สมัครเดือนนี้ ${ov.users.month.toLocaleString('en-US')}`}
        segs={[
          { label: `ทดลองใช้ ${ov.trialDays} วัน`, value: ov.users.trial, color: '#4A2C1C' },
          { label: 'จ่ายแล้ว', value: ov.users.paid, color: '#C9A78F' },
          { label: 'หมดอายุ', value: ov.users.expired, color: '#E8E1DA' },
        ]}
      />
      <BigStat
        label="รายได้เดือนนี้"
        value={ov.revenue.month.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        unit="THB"
        note={`${ov.revenue.orders} รายการ`}
        segs={ov.revenue.byPlan.map((p, i) => ({ label: `${PLAN_TH[p.plan] ?? p.plan} ${p.orders} · ${p.amount.toLocaleString('en-US')}`, value: p.amount, color: i === 0 ? '#4A2C1C' : '#C9A78F' }))}
      />
    </>
  )
}

async function SlipsCard({ slipsPromise }: { slipsPromise: Promise<PromptPayListResult | null> }) {
  const slips = await slipsPromise
  const orders: PromptPayReviewOrder[] = slips?.state === 'ok' ? slips.orders : []
  return (
    <Card flush title="สลิปต้องจัดการ" count={`${Math.min(orders.length, 4)} จาก ${orders.length}`} description="สลิปที่ระบบตรวจเองไม่ได้ เก่าสุดอยู่บน">
      <ul className="br-rows">
        {orders.slice(0, 4).map((o) => (
          <li key={o.id} className="flex items-center gap-3 border-t border-fu-line px-5 py-3">
            <div className="min-w-0 flex-1">
              <b className="block truncate font-medium text-fu-ink">
                {o.email ?? 'ผู้เรียน'} · {PLAN_TH[o.plan] ?? o.plan}
              </b>
              <span className="text-[12px] text-fu-faint">{formatDate(o.createdAt)}</span>
            </div>
            {o.slipAmount !== null && o.slipAmount !== o.amountThb && (
              <Badge tone="warning">{o.slipAmount < o.amountThb ? `ยอดขาด ${(o.amountThb - o.slipAmount).toFixed(2)}` : `ยอดเกิน ${(o.slipAmount - o.amountThb).toFixed(2)}`}</Badge>
            )}
            <b className="font-bold text-fu-ink">{formatTHB(o.amountThb)}</b>
            <Link href={`/payments?open=${o.id}`} className="br-press rounded-fu-md border border-fu-line-strong px-3 py-1.5 text-fu-ink hover:bg-fu-hover">
              เปิด
            </Link>
          </li>
        ))}
        {!orders.length && <li className="border-t border-fu-line px-5 py-4 text-fu-muted">ไม่มีสลิปรอ</li>}
      </ul>
      <Link href="/payments" className="block border-t border-fu-line px-5 py-3 font-medium text-fu-ink hover:bg-fu-hover">
        ดูทั้งหมด
      </Link>
    </Card>
  )
}

async function ReportsCard({ feedPromise }: { feedPromise: Promise<FeedResult> }) {
  const feed = await feedPromise
  const reports: FeedReport[] = feed.state === 'ok' ? [...feed.reports].sort((a, b) => b.createdAt - a.createdAt) : []
  const dayStart = bkkDayStart()
  const reportsToday = reports.filter((r) => r.createdAt >= dayStart).length
  return (
    <Card flush title="แจ้งปัญหาล่าสุด" count={`${reportsToday} ใหม่`} description="ผู้เรียนกดแจ้งจากหน้าข้อสอบ ไม่มีชื่อผู้แจ้ง">
      <ul className="br-rows">
        {reports.slice(0, 4).map((r) => (
          <li key={r.id} className="flex items-center gap-3 border-t border-fu-line px-5 py-3">
            <div className="min-w-0 flex-1">
              <b className="block truncate font-medium text-fu-ink">
                <span className="font-fu-mono text-[13px]">{r.questionId}</span> · {REASON_TH[r.reason] ?? r.reason}
              </b>
              <span className="block truncate text-[12px] text-fu-faint">
                {formatDate(r.createdAt)}
                {r.note ? ` · “${r.note}”` : ''}
              </span>
            </div>
            <Link href={`/reports?q=${encodeURIComponent(r.questionId)}`} className="br-press rounded-fu-md border border-fu-line-strong px-3 py-1.5 text-fu-ink hover:bg-fu-hover">
              เปิด
            </Link>
          </li>
        ))}
        {!reports.length && <li className="border-t border-fu-line px-5 py-4 text-fu-muted">{feed.state === 'ok' ? 'ยังไม่มีการแจ้งปัญหา' : 'ยังอ่านการแจ้งปัญหาจากแอปไม่ได้'}</li>}
      </ul>
      <Link href="/reports" className="block border-t border-fu-line px-5 py-3 font-medium text-fu-ink hover:bg-fu-hover">
        ดูทั้งหมด
      </Link>
    </Card>
  )
}

const env = () => getAdminWorkerEnv()

export default async function OverviewPage() {
  const staff = await requireStaff()
  const isAdmin = staff.role === 'admin'
  const operator = staff.user.email ?? undefined
  const [counts, workerEnv] = await Promise.all([getQuestionStatusCounts(), env()])
  const drafts = counts.draft
  const inReview = counts['in-review']
  const published = counts.published

  const overviewPromise = isAdmin
    ? workerAdmin<AdminOverview>(workerEnv, 'overview', isAdminOverview, { scope: 'read', operator })
    : Promise.resolve(null as null)
  const slipsPromise = isAdmin ? listPromptPayReviews(workerEnv, undefined, operator) : Promise.resolve(null)
  const feedPromise = fetchReports(workerEnv, undefined, operator)

  return (
    <>
      <PageHeader icon="home" title="ภาพรวม" description="สิ่งที่รอคุณวันนี้อยู่ด้านบน ตัวเลขหลักของ BeeReady อยู่ถัดลงมา" />
      <Suspense fallback={<StatsSkeleton />}>
        <OverviewWorkerTiles
          isAdmin={isAdmin}
          drafts={drafts}
          inReview={inReview}
          overviewPromise={overviewPromise}
          slipsPromise={slipsPromise}
          feedPromise={feedPromise}
        />
      </Suspense>

      <div className="br-tiles mb-5 grid grid-cols-1 gap-3 lg:grid-cols-3">
        {isAdmin && (
          <Suspense
            fallback={
              <>
                <BigStatSkeleton />
                <BigStatSkeleton />
              </>
            }
          >
            <AdminBigStats overviewPromise={overviewPromise} />
          </Suspense>
        )}
        <BigStat
          label="ข้อสอบในคลังแอดมิน"
          value={(drafts + inReview + published).toLocaleString('en-US')}
          unit="ข้อ"
          segs={[
            { label: 'เผยแพร่แล้ว', value: published, color: '#2E9E5B' },
            { label: 'รอตรวจ', value: inReview, color: '#FFC93C' },
            { label: 'ฉบับร่าง', value: drafts, color: '#E8E1DA' },
          ]}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {isAdmin && (
          <Suspense fallback={<CardSkeleton />}>
            <SlipsCard slipsPromise={slipsPromise} />
          </Suspense>
        )}
        <Suspense fallback={<CardSkeleton />}>
          <ReportsCard feedPromise={feedPromise} />
        </Suspense>
      </div>
    </>
  )
}
