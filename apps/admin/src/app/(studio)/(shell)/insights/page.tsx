import Link from 'next/link.js'

import { GATES, INSIGHT_DAYS, type InsightDays, type Insights, isInsights, nextStep, shownSources, SOURCE_TH, type SourceCounts } from '@/lib/insights'
import { getAdminWorkerEnv, workerAdmin } from '@/lib/worker-admin'
import { InsightLink } from '@/studio/components/insight-link'
import { InsightTests } from '@/studio/components/insight-tests'
import { Card, Notice, PageHeader } from '@/studio/components/page'
import { formatDate } from '@/studio/questions'
import { requireStaff } from '@/studio/server'
import { cx } from '@/studio/ui/cx'
import { Icon } from '@/studio/ui/icons'

export const metadata = { title: 'อินไซต์' }

const one = (v: string | string[] | undefined) => [v].flat()[0] ?? ''
const num = (n: number) => n.toLocaleString('en-US')
const COLS: { key: keyof SourceCounts; label: string }[] = [
  { key: 'visits', label: 'เข้าเว็บ' },
  { key: 'freeStart', label: 'เริ่มข้อสอบฟรี' },
  { key: 'registerStart', label: 'เปิดหน้าสมัคร' },
  { key: 'registerDone', label: 'สมัครเสร็จ' },
  { key: 'paid', label: 'จ่ายเงิน' },
]

function Next({ steps }: { steps: Insights['steps'] }) {
  const s = nextStep(steps)
  return (
    <section className="mb-4 grid items-center gap-3 rounded-fu-xl border border-[#ecdfd6] bg-[#fcf8f6] px-5 py-4 lg:grid-cols-[40px_1fr_260px] lg:gap-4 lg:px-6 lg:py-5">
      <span className="hidden size-10 place-items-center rounded-fu-lg bg-fu-honey-soft text-fu-accent lg:grid">
        <Icon name="bulb" size={20} />
      </span>
      <div>
        <h2 className="text-[17px] font-bold leading-6 text-fu-ink lg:text-[20px] lg:leading-7">{s.title}</h2>
        <p className="mt-0.5 max-w-[60ch] text-[14px] text-fu-muted">{s.text}</p>
      </div>
      <div>
        <div className="flex justify-between text-[12px] leading-4 text-fu-muted">
          <span>{s.bar.label}</span>
          <b className="text-fu-ink">
            {num(s.bar.value)} จาก {num(s.bar.of)}
          </b>
        </div>
        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-fu-line">
          <span className="block h-full origin-left animate-[br-grow_.6s_cubic-bezier(.2,.7,.2,1)_both] rounded-full bg-fu-accent" style={{ width: `${Math.min(100, (s.bar.value / s.bar.of) * 100)}%` }} />
        </div>
      </div>
    </section>
  )
}

/** Where people stop: each step as a bar, compared with the first step of its part. */
function Steps({ steps }: { steps: Insights['steps'] }) {
  const max = Math.max(1, ...GATES.flatMap((g) => g.steps.map((s) => steps[s.key] ?? 0)))
  return (
    <>
      {GATES.map((g) => {
        const first = steps[g.steps[0]!.key] ?? 0
        return (
          <div key={g.label} className="grid gap-2 border-t border-fu-line px-5 py-3 lg:grid-cols-[132px_1fr] lg:gap-5 lg:py-4">
            <h3 className="text-[14px] font-bold leading-5 text-fu-ink">{g.label}</h3>
            <dl className="flex flex-col gap-2">
              {g.steps.map((s, i) => {
                const v = steps[s.key] ?? 0
                return (
                  <div key={s.key} className="grid grid-cols-[104px_1fr] items-center gap-2 leading-5 lg:grid-cols-[120px_1fr] lg:gap-3">
                    <dt className="text-[13px] text-fu-muted lg:text-[14px]">{s.label}</dt>
                    <dd className="flex items-center gap-2 text-[14px]">
                      <span
                        aria-hidden
                        className={cx('block h-3.5 shrink-0 origin-left animate-[br-grow_.6s_cubic-bezier(.2,.7,.2,1)_both]', v ? 'min-w-1 rounded-r-[4px] bg-[#c9a78f]' : 'w-0.5 bg-fu-line-strong')}
                        style={v ? { width: `calc((100% - 104px) * ${v / max})` } : undefined}
                      />
                      <span className="whitespace-nowrap">
                        <b className="tabular-nums text-fu-ink">{num(v)}</b>
                        {i > 0 && <span className="ml-2 text-[12px] text-fu-faint">จาก {num(first)}</span>}
                      </span>
                    </dd>
                  </div>
                )
              })}
            </dl>
          </div>
        )
      })}
    </>
  )
}

const Num = ({ v, small }: { v: number; small?: boolean }) => <span className={cx('tabular-nums', small ? 'text-[14px]' : 'text-[16px]', v ? 'font-bold text-fu-ink' : 'text-fu-faint')}>{num(v)}</span>

/** Where people come from: one row per channel, with the tags of its links under it. */
function Sources({ data }: { data: Insights }) {
  const rows = shownSources(data.sources)
  return (
    <>
      <table className="hidden w-full text-left text-[14px] md:table">
        <thead className="border-t border-fu-line bg-fu-sunken text-[12px] text-fu-muted">
          <tr>
            <th className="py-2.5 pl-5 font-normal">ที่มา</th>
            {COLS.map((c, i) => (
              <th key={c.key} className={cx('px-2 py-2.5 text-right font-normal', i === COLS.length - 1 && 'pr-5')}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        {rows.map((r) => (
          <tbody key={r.key} className="border-t border-fu-line">
            <tr>
              <th scope="row" className="py-3 pl-5 font-normal">
                <b className="block font-medium text-fu-ink">{SOURCE_TH[r.key].label}</b>
                <span className="text-[12px] leading-4 text-fu-faint">{SOURCE_TH[r.key].note}</span>
              </th>
              {COLS.map((c, i) => (
                <td key={c.key} className={cx('px-2 text-right', i === COLS.length - 1 && 'pr-5')}>
                  <Num v={r[c.key]} />
                </td>
              ))}
            </tr>
            {r.tags.map((t) => (
              <tr key={t.ref}>
                <th scope="row" className="break-all pb-2.5 pl-10 font-normal text-fu-muted">{t.ref}</th>
                {COLS.map((c, i) => (
                  <td key={c.key} className={cx('px-2 pb-2.5 text-right', i === COLS.length - 1 && 'pr-5')}>
                    <Num v={t[c.key]} small />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <ul className="md:hidden">
        {rows.map((r) => (
          <li key={r.key} className="border-t border-fu-line px-5 py-3">
            <b className="block text-[15px] font-medium text-fu-ink">{SOURCE_TH[r.key].label}</b>
            <span className="block text-[13px] leading-[18px] text-fu-faint">{SOURCE_TH[r.key].note}</span>
            <dl className="mt-2 grid grid-cols-5 gap-1.5">
              {COLS.map((c) => (
                <div key={c.key} className="flex flex-col-reverse justify-end">
                  <dt className="text-[12px] leading-4 text-fu-muted">{c.label}</dt>
                  <dd><Num v={r[c.key]} /></dd>
                </div>
              ))}
            </dl>
            {r.tags.map((t) => (
              <div key={t.ref} className="mt-2.5">
                <span className="block break-all text-[13px] text-fu-muted">{t.ref}</span>
                <div className="grid grid-cols-5 gap-1.5">
                  {COLS.map((c) => (
                    <span key={c.key} aria-label={`${c.label} ${t[c.key]}`}><Num v={t[c.key]} small /></span>
                  ))}
                </div>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </>
  )
}

type Href = (patch: { days?: InsightDays; tests?: boolean }) => string

function Period({ days, href }: { days: InsightDays; href: Href }) {
  return (
    <nav aria-label="ช่วงเวลา" className="grid h-11 grid-cols-4 rounded-fu-lg border border-fu-line bg-fu-sunken p-[3px] text-[14px] sm:h-9">
      {INSIGHT_DAYS.map((d) => (
        <Link key={d} href={href({ days: d })} scroll={false} aria-current={d === days ? 'true' : undefined} className={cx('flex items-center justify-center rounded-fu-md px-3 focus-visible:outline-2 focus-visible:outline-fu-series-2', d === days ? 'bg-fu-surface font-medium text-fu-ink shadow-[0_1px_2px_rgba(74,44,28,.12)]' : 'text-fu-muted hover:text-fu-ink')}>
          {d === 'all' ? 'ทั้งหมด' : `${d} วัน`}
        </Link>
      ))}
    </nav>
  )
}

/** Insights: where people come from, where they stop, and what to do next (L approved 2026-12-26). */
export default async function InsightsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaff('admin')
  const raw = await searchParams
  const asked = one(raw.days)
  const days: InsightDays = INSIGHT_DAYS.find((d) => d === asked) ?? '7'
  const workerEnv = await getAdminWorkerEnv()
  const res = await workerAdmin<Insights>(workerEnv, `insights?days=${days}`, isInsights, {
    scope: 'read',
    operator: staff.user.email ?? undefined,
  })
  const data = res.state === 'ok' ? res.data : null
  const href: Href = (patch) => {
    const p = new URLSearchParams()
    const d = patch.days ?? days
    if (d !== '7') p.set('days', d)
    if (patch.tests) p.set('tests', '1')
    const s = p.toString()
    return s ? `/insights?${s}` : '/insights'
  }
  const testCount = data ? data.tests.taps + data.tests.payments.length : 0
  const thaiDay = (d?: string | null) => d?.split('-').reverse().join('/')
  const since = thaiDay(data?.since)
  const visitsSince = thaiDay(data?.visitsSince)

  return (
    <>
      <PageHeader
        icon="chart"
        title={
          <span className="flex flex-wrap items-center gap-x-3">
            อินไซต์
            {data && <span className="hidden rounded-full border border-fu-line-strong px-2 py-0.5 text-[12px] font-medium leading-4 text-fu-muted sm:inline">ตัวเลขจริง ถึง {formatDate(Date.now())}</span>}
          </span>
        }
        description="คนมาจากไหน หยุดตรงไหน และควรทำอะไรต่อ"
        actions={
          <div className="flex flex-wrap items-center gap-3 max-sm:hidden">
            {data && <Period days={days} href={href} />}
            <InsightLink />
          </div>
        }
      />
      {res.state === 'off' && <Notice tone="warning">ยังไม่ได้เชื่อมแอดมินกับแอป ตั้งค่า SETTINGS_PUSH_URL และ SETTINGS_WRITE_TOKEN</Notice>}
      {res.state === 'error' && <Notice tone="negative">โหลดตัวเลขไม่ได้: {res.message}</Notice>}
      {data && (
        <>
          <div className="mb-4 sm:hidden">
            <Period days={days} href={href} />
          </div>
          <Next steps={data.steps} />
          <Card flush className="mb-4" title="คนหยุดตรงไหน" description={`นับเป็นครั้ง ไม่ใช่จำนวนคน ${since ? `เริ่มนับ ${since} ` : ''}และอาจยังมีการทดสอบของทีมที่ไม่ได้ติดแท็กปนอยู่`}>
            <Steps steps={data.steps} />
          </Card>
          <Card flush title="มาจากไหน" description={`รู้ที่มาได้เฉพาะคนที่กดลิงก์ที่ติดแท็ก${visitsSince ? ` เริ่มนับการเข้าเว็บ ${visitsSince}` : ''}`}>
            <Sources data={data} />
            <div className="flex items-center justify-between gap-3 border-t border-fu-line px-5 py-3 text-[14px] text-fu-muted">
              ไม่รวมการทดสอบของทีม {num(testCount)} รายการ
              <Link href={href({ tests: true })} scroll={false} className="br-press inline-flex h-11 shrink-0 items-center rounded-fu-md border border-fu-line-strong px-3 font-medium text-fu-ink hover:bg-fu-hover sm:h-8">
                ดู<span className="hidden sm:inline">รายการทดสอบ</span>
              </Link>
            </div>
          </Card>
          <InsightLink className="mt-4 h-11 w-full text-[16px] sm:hidden" />
          {one(raw.tests) === '1' && <InsightTests tests={data.tests} closeHref={href({})} />}
        </>
      )}
    </>
  )
}
