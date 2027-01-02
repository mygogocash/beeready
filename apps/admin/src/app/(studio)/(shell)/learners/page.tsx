import dynamic from 'next/dynamic.js'
import Link from 'next/link.js'

import { isLearnerDetail, isLearnerId, isLearnerList, PROVIDER_TH, STATE_TH, type LearnerDetail, type LearnerList } from '@/lib/learners'
import { getAdminWorkerEnv, workerAdmin } from '@/lib/worker-admin'
import { requireStaff } from '@/studio/server'
import { LearnerAvatar } from '@/studio/components/avatar'
import { Card, Notice, PageHeader, StatCard, Table, Tiles } from '@/studio/components/page'
import { formatDay, formatRecent } from '@/studio/questions'
import { PLAN_TH } from '@/studio/labels'
import { Icon } from '@/studio/ui/icons'

const LearnerPanel = dynamic(() => import('@/studio/components/learner-panel').then((m) => m.LearnerPanel))

export const metadata = { title: 'ผู้เรียน' }

type SP = { q?: string; state?: string; provider?: string; page?: string; open?: string }
const one = (v: string | string[] | undefined) => [v].flat()[0] ?? ''

const PILL: Record<string, string> = {
  paid: 'bg-fu-positive-soft text-fu-positive-text',
  trial: 'bg-fu-warning-soft text-fu-warning-text',
  expired: 'bg-fu-sunken text-fu-muted',
}

export default async function LearnersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaff('admin')
  const raw = await searchParams
  const sp: SP = { q: one(raw.q), state: one(raw.state), provider: one(raw.provider), page: one(raw.page), open: one(raw.open) }
  const qs = new URLSearchParams(Object.entries({ q: sp.q, state: sp.state, provider: sp.provider, page: sp.page }).filter(([, v]) => v) as [string, string][])
  const workerEnv = await getAdminWorkerEnv()
  const operator = staff.user.email ?? undefined
  const openId = sp.open && isLearnerId(sp.open) ? sp.open : ''
  const [res, detail] = await Promise.all([
    workerAdmin<LearnerList>(workerEnv, `learners?${qs}`, isLearnerList, { scope: 'read', operator }),
    openId ? workerAdmin<LearnerDetail>(workerEnv, `learners/${openId}`, isLearnerDetail, { scope: 'read', operator }) : Promise.resolve(null),
  ])
  const list = res.state === 'ok' ? res.data : null
  const href = (patch: Partial<SP>) => {
    const next = { q: sp.q, state: sp.state, provider: sp.provider, page: sp.page, ...patch }
    const p = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][])
    const s = p.toString()
    return s ? `/learners?${s}` : '/learners'
  }
  const c = list?.counts
  const tile = (state: string, label: string, tone: 'neutral' | 'warning' | 'positive', note: string, value?: number) => (
    <Link href={href({ state: state === 'all' ? '' : state, page: '', open: '' })} className="br-press block rounded-fu-xl">
      <StatCard label={label} value={value ?? '–'} unit="คน" note={note} tone={tone} on={(sp.state || 'all') === state} />
    </Link>
  )
  return (
    <>
      <PageHeader icon="users" title="ผู้เรียน" description="ทุกบัญชีที่สมัคร ดูสิทธิ์ การจ่ายเงิน และเครื่องที่ใช้อยู่ ช่วยเหลือผู้เรียนจากที่นี่" />
      {res.state === 'off' && <div className="mb-4"><Notice tone="warning">ยังไม่ได้เชื่อมแอดมินกับแอป ตั้งค่า SETTINGS_PUSH_URL และ SETTINGS_WRITE_TOKEN</Notice></div>}
      {res.state === 'error' && <div className="mb-4"><Notice tone="negative">โหลดรายชื่อไม่ได้: {res.message}</Notice></div>}
      <Tiles>
        {tile('all', 'ทั้งหมด', 'neutral', 'สมัครแล้ว', c?.all)}
        {tile('trial', 'ทดลองฟรี', 'warning', 'ยังมีสิทธิ์ใช้ฟรี', c?.trial)}
        {tile('paid', 'จ่ายแล้ว', 'positive', 'มีแพ็กเกจอยู่', c?.paid)}
        {tile('expired', 'หมดอายุ', 'neutral', 'ไม่ได้ต่อสิทธิ์', c?.expired)}
      </Tiles>
      <Card title="รายชื่อผู้เรียน" count={list ? `${list.rows.length} จาก ${list.total.toLocaleString('en-US')}` : undefined} description="เรียงตามใช้ล่าสุด" className="mt-4" flush>
        <form method="get" className="flex flex-wrap items-center gap-2 px-5 pb-4">
          {sp.state && <input type="hidden" name="state" value={sp.state} />}
          <select name="provider" defaultValue={sp.provider} aria-label="เข้าระบบด้วย" className="h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 text-[14px] text-fu-ink">
            <option value="">เข้าระบบด้วย: ทั้งหมด</option>
            {Object.entries(PROVIDER_TH).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          <label className="flex h-9 min-w-64 flex-1 items-center gap-2 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 focus-within:border-fu-series-2">
            <Icon name="search" size={16} className="text-fu-muted" />
            <input name="q" defaultValue={sp.q} placeholder="ค้นหา username อีเมล หรือเลขคำสั่งซื้อ" aria-label="ค้นหา" className="w-full bg-transparent text-[14px] text-fu-ink outline-none placeholder:text-fu-faint" />
          </label>
          <button className="br-press h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-4 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">ค้นหา</button>
        </form>
        <Table
          bare
          head={['ผู้เรียน', 'เข้าระบบด้วย', 'สิทธิ์', 'หมดอายุ', 'สมัคร', 'ใช้ล่าสุด ↓', 'เครื่อง', '']}
          empty={list && !list.rows.length ? <p className="border-t border-fu-line px-5 py-8 text-center text-[14px] text-fu-muted">ไม่พบผู้เรียน</p> : undefined}
        >
          {(list?.rows ?? []).map((r) => {
            const [art, color] = (r.avatar ?? '').split('|')
            return (
              <tr key={r.id} className={sp.open === r.id ? 'br-hl' : undefined}>
                <td>
                  <div className="flex items-center gap-2.5">
                    <LearnerAvatar id={art} color={color} />
                    <div className="min-w-0 leading-5">
                      <div className="font-medium text-fu-ink">{r.username ?? <span className="text-fu-muted">ยังไม่ตั้ง username</span>}</div>
                      <div className="truncate text-[12px] text-fu-muted">{r.email ?? r.payEmail ?? `บัญชี ${PROVIDER_TH[r.providers[0] ?? ''] ?? ''}`}</div>
                    </div>
                  </div>
                </td>
                <td>{r.providers.map((p) => PROVIDER_TH[p] ?? p).join(', ') || '–'}</td>
                <td>
                  <span className={`rounded-full px-2 py-0.5 text-[12px] font-medium ${PILL[r.state]}`}>{r.state === 'paid' && r.plan ? PLAN_TH[r.plan] ?? r.plan : STATE_TH[r.state]}</span>
                </td>
                <td className="tabular-nums">{formatDay(r.until)}</td>
                <td className="tabular-nums">{formatDay(r.createdAt)}</td>
                <td className="tabular-nums">{formatRecent(r.lastSeen)}</td>
                <td className="tabular-nums">{r.devices} / {list?.maxDevices ?? 2}</td>
                <td className="text-right">
                  <Link href={href({ open: r.id })} scroll={false} className="br-press inline-flex h-8 items-center rounded-fu-md border border-fu-line-strong px-3 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">
                    เปิด
                  </Link>
                </td>
              </tr>
            )
          })}
        </Table>
        {list && list.pages > 1 && (
          <div className="flex items-center justify-between border-t border-fu-line px-5 py-3 text-[14px] text-fu-muted">
            <span>หน้า {list.page} จาก {list.pages}</span>
            <div className="flex gap-2">
              {list.page > 1 && <Link className="br-press rounded-fu-md border border-fu-line-strong px-3 py-1.5 text-fu-ink" href={href({ page: String(list.page - 1), open: '' })}>ก่อนหน้า</Link>}
              {list.page < list.pages && <Link className="br-press rounded-fu-md border border-fu-line-strong px-3 py-1.5 text-fu-ink" href={href({ page: String(list.page + 1), open: '' })}>ถัดไป</Link>}
            </div>
          </div>
        )}
      </Card>
      {sp.open && (
        <LearnerPanel
          key={sp.open}
          id={sp.open}
          closeHref={href({ open: '' })}
          initialData={detail?.state === 'ok' ? detail.data : null}
          initialError={
            !openId
              ? 'รหัสผู้เรียนไม่ถูกต้อง'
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
