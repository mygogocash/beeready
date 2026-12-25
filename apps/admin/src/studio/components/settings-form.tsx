'use client'
import { useRouter } from 'next/navigation.js'
import { type ReactNode, useState, useTransition } from 'react'

import { isSafeHttpsUrl, promosOverlap, type LearningSetting, type OfficialDate, type Pricing, type PromoRun, type PromoSetting, type SessionSetting } from '@beeready/shared'

import type { FullSetTime, SettingKey } from '@/lib/kru-settings'
import type { PushResult } from '@/lib/settings-push'
import { saveSetting } from '@/studio/actions/content'
import { Notice } from '@/studio/components/page'
import { formatDate } from '@/studio/questions'
import { Badge } from '@/studio/ui/badge'
import { Button } from '@/studio/ui/button'
import { cx } from '@/studio/ui/cx'
import { Dialog } from '@/studio/ui/dialog'
import { DropdownMenu } from '@/studio/ui/dropdown-menu'
import { Icon } from '@/studio/ui/icons'
import { Input } from '@/studio/ui/input'

import { KRU_CATALOG } from '@beeready/shared'
const FULL_TITLE: Record<string, string> = Object.fromEntries(KRU_CATALOG.sets.map((x) => [x.id, x.title]))

type Block<T> = { value: T; version: string | null; saved: boolean }

const LEARNING_SUBJECTS = [
  { id: 'a-analysis', label: 'คิดวิเคราะห์', sub: 'ใช้กับแถบผ่านและสถานะผ่านแล้ว' },
  { id: 'a-english', label: 'ภาษาอังกฤษ', sub: '' },
  { id: 'a-teacher', label: 'ข้าราชการที่ดี', sub: '' },
] as const

const TABS = ['ราคา', 'ช่วงฟรี', 'วันสอบ', 'การใช้งาน'] as const
type Tab = (typeof TABS)[number]

/** One labelled row of a settings card: name and rule on the left, the control on the right. */
function Row({ label, sub, children, help }: { label: string; sub?: string; children: ReactNode; help?: ReactNode }) {
  return (
    <div className="grid gap-2 py-2.5 sm:grid-cols-[260px_1fr] sm:gap-6">
      <div>
        <div className="font-bold text-fu-ink">{label}</div>
        {sub && <div className="text-[12px] text-fu-faint">{sub}</div>}
      </div>
      <div>
        <div className="flex flex-wrap items-center gap-2">{children}</div>
        {help && <div className="mt-1 text-[12px] text-fu-faint">{help}</div>}
      </div>
    </div>
  )
}

/** A right-aligned number box with its unit after it. */
function Num({ value, onChange, unit, min, max, placeholder, label }: { value: number | ''; onChange: (n: number | '') => void; unit: string; min?: number; max?: number; placeholder?: string; label: string }) {
  return (
    <span className="flex w-[180px] items-center gap-2">
      <input
        aria-label={label}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        className="h-9 w-24 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 text-right text-[14px] text-fu-ink outline-none placeholder:text-fu-faint focus:border-fu-series-2 focus:shadow-[0_0_0_3px_#d6effc] disabled:bg-fu-sunken"
      />
      <span className="text-fu-muted">{unit}</span>
    </span>
  )
}

/** A settings card with a title, its rule, the rows, and a footer with the save state and the buttons. */
function Section({ title, sub, children, foot, onCancel, onSave, pending, canEdit, action }: { title: string; sub: string; children: ReactNode; foot: string; onCancel: () => void; onSave: () => void; pending: boolean; canEdit: boolean; action?: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-fu-xl border border-fu-line bg-fu-surface">
      <div className="flex items-start gap-3 px-6 pt-5">
        <div className="flex-1">
          <h2 className="text-[16px] font-bold text-fu-ink">{title}</h2>
          <p className="text-fu-muted">{sub}</p>
        </div>
        {action}
      </div>
      <fieldset disabled={!canEdit || pending} className="px-6 pb-4 pt-2">
        {children}
      </fieldset>
      <div className="flex flex-wrap items-center gap-2 border-t border-fu-line bg-[#fbf8f6] px-6 py-3">
        <span className="flex-1 text-[12px] text-fu-faint">{foot}</span>
        <Button variant="secondary" disabled={!canEdit || pending} onClick={onCancel}>
          ยกเลิก
        </Button>
        <Button variant="accent" disabled={!canEdit || pending} onClick={onSave}>
          {pending ? 'กำลังบันทึก…' : 'บันทึก'}
        </Button>
      </div>
    </section>
  )
}

const footOf = (b: { saved: boolean; version: string | null }) => (b.saved && b.version ? `บันทึกล่าสุด ${formatDate(b.version)}` : 'ยังไม่เคยบันทึก · ใช้ค่าเริ่มต้นของแอป')

const DAY = 86_400_000
const BKK = 7 * 3_600_000
/** Bangkok calendar day (yyyy-mm-dd) to the Unix ms it starts at, and back. */
const dayStart = (iso: string) => Date.parse(`${iso}T00:00:00+07:00`)
const isoOf = (ms: number) => new Date(ms + BKK).toISOString().slice(0, 10)
const thaiShort = (ms: number) => new Date(ms).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'Asia/Bangkok' })
type PromoDraft = { id: string; name: string; start: string; end: string; spots: number | ''; days: number | '' }

/** Repeatable free promos (L, 2026-12-21): list + the edit form under it (frame a6_set_free). */
function PromoRuns({ list, taken, legacy, canEdit, pending, onSave }: { list: PromoRun[]; taken: Record<string, number>; legacy: { spots: number; days: number } | null; canEdit: boolean; pending: boolean; onSave: (next: PromoRun[]) => void }) {
  const [draft, setDraft] = useState<PromoDraft | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const now = Date.now()
  const rows = [...list].sort((a, b) => b.startsAt - a.startsAt)
  const used = (id: string) => taken[id] ?? 0
  const state = (p: PromoRun) => (now < p.startsAt ? ['รอเริ่ม', 'neutral'] : now >= p.endsAt ? ['จบแล้ว', 'neutral'] : used(p.id) >= p.spots ? ['เต็มแล้ว', 'warning'] : ['กำลังใช้', 'positive']) as [string, 'neutral' | 'warning' | 'positive']
  const open = (p?: PromoRun) => {
    setErr(null)
    setDraft(p ? { id: p.id, name: p.name, start: isoOf(p.startsAt), end: isoOf(p.endsAt - DAY), spots: p.spots, days: p.days } : { id: '', name: '', start: isoOf(now), end: isoOf(now + 13 * DAY), spots: 1000, days: 60 })
  }
  const save = () => {
    if (!draft) return
    const startsAt = dayStart(draft.start)
    const endsAt = dayStart(draft.end) + DAY
    if (!draft.name.trim()) return setErr('ใส่ชื่อโปร')
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt) return setErr('วันจบต้องไม่ก่อนวันเริ่ม')
    if (!draft.spots || draft.spots < 1) return setErr('สิทธิ์ต้องมีอย่างน้อย 1 คน')
    if (!draft.days || draft.days < 1) return setErr('ใช้ฟรีอย่างน้อย 1 วัน')
    const run: PromoRun = { id: draft.id || `p-${Date.now().toString(36)}`, name: draft.name.trim(), startsAt, endsAt, spots: draft.spots, days: draft.days }
    const next = [...list.filter((x) => x.id !== run.id), run]
    if (promosOverlap(next)) return setErr('ช่วงเวลาทับกับโปรอื่น')
    onSave(next)
    setDraft(null)
  }
  const editing = draft ? list.find((x) => x.id === draft.id) : undefined
  const left = draft && draft.spots ? Math.max(0, draft.spots - (editing ? used(editing.id) : 0)) : 0
  return (
    <section className="overflow-hidden rounded-fu-xl border border-fu-line bg-fu-surface">
      <div className="flex items-start gap-3 px-6 pt-5">
        <div className="flex-1">
          <h2 className="flex items-center gap-2 text-[16px] font-bold text-fu-ink">โปรใช้ฟรี <Badge>{list.length} โปร</Badge></h2>
          <p className="text-fu-muted">ในช่วงเวลาที่ตั้ง คนสมัครใหม่ได้ใช้ฟรีตามจำนวนสิทธิ์ เปิดโปรใหม่ได้เรื่อย ๆ</p>
        </div>
        <Button variant="accent" disabled={!canEdit || pending} onClick={() => open()} leading={<Icon name="plus" size={16} />}>สร้างโปรใหม่</Button>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-[14px]">
          <thead className="bg-fu-sunken text-[12px] text-fu-muted">
            <tr>{['ชื่อโปร', 'ช่วงเวลา', 'สิทธิ์ที่ใช้ได้', 'ใช้ฟรี', 'สถานะ', ''].map((h, i) => <th key={i} className={cx('py-2 font-normal', i === 0 ? 'pl-6' : 'pl-3', i === 5 && 'pr-6')}>{h}</th>)}</tr>
          </thead>
          <tbody className="br-rows">
            {rows.map((p) => {
              const [label, tone] = state(p)
              return (
                <tr key={p.id} className={cx('border-t border-fu-line', draft?.id === p.id && 'br-hl')}>
                  <td className="py-2.5 pl-6 font-medium text-fu-ink">{p.name}</td>
                  <td className="pl-3 tabular-nums">{dmy(isoOf(p.startsAt))} – {dmy(isoOf(p.endsAt - DAY))}</td>
                  <td className="pl-3 tabular-nums">{used(p.id).toLocaleString('en-US')} / {p.spots.toLocaleString('en-US')} คน</td>
                  <td className="pl-3 tabular-nums">{p.days} วัน</td>
                  <td className="pl-3"><Badge tone={tone}>{label}</Badge></td>
                  <td className="pl-3 pr-6 text-right"><Button variant="secondary" size="sm" disabled={!canEdit || pending} onClick={() => open(p)}>แก้ไข</Button></td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!rows.length && (
          <p className="border-t border-fu-line px-6 py-5 text-[14px] text-fu-muted">
            ยังไม่มีโปรในรายการ{legacy && legacy.spots > 0 ? ` · ตอนนี้ใช้โปรเปิดตัวเดิม ${legacy.spots.toLocaleString('en-US')} คนแรก ใช้ฟรี ${legacy.days} วัน (ใช้ไปแล้ว ${used('launch').toLocaleString('en-US')}) จนกว่าจะบันทึกโปรแรก` : ''}
          </p>
        )}
      </div>
      {draft && (
        <div className="br-page border-t border-fu-line bg-[#fbf8f6] px-6 py-4">
          <h3 className="text-[15px] font-bold text-fu-ink">{editing ? `แก้ไขโปร · ${editing.name}` : 'สร้างโปรใหม่'}</h3>
          <p className="text-[13px] text-fu-muted">{editing ? 'แก้ระหว่างโปรได้ คนที่ได้สิทธิ์ไปแล้วไม่เปลี่ยน' : 'ตั้งชื่อ ช่วงเวลา จำนวนสิทธิ์ และวันใช้ฟรี'}</p>
          <fieldset disabled={!canEdit || pending} className="mt-2">
            <Row label="ชื่อโปร" sub="ทีมเห็นคนเดียว">
              <input aria-label="ชื่อโปร" value={draft.name} maxLength={80} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="h-9 w-72 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 text-[14px] text-fu-ink outline-none focus:border-fu-series-2" />
            </Row>
            <Row label="ช่วงเวลา" sub="สมัครในช่วงนี้จึงได้สิทธิ์" help="ช่วงเวลาของแต่ละโปรห้ามทับกัน">
              <input type="date" aria-label="วันเริ่ม" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} className="h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 text-[14px] text-fu-ink" />
              <span className="text-fu-muted">ถึง</span>
              <input type="date" aria-label="วันจบ" value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.target.value })} className="h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 text-[14px] text-fu-ink" />
            </Row>
            <Row label="สิทธิ์ที่ใช้ได้" sub="จำนวนคนแรกที่ได้ใช้ฟรี" help={editing ? `ใช้ไปแล้ว ${used(editing.id).toLocaleString('en-US')} · เหลือ ${left.toLocaleString('en-US')} · ตัวนับบนหน้า Landing ใช้ตัวเลขนี้` : 'ตัวนับบนหน้า Landing ใช้ตัวเลขนี้'}>
              <Num label="สิทธิ์ที่ใช้ได้" value={draft.spots} min={1} unit="คน" onChange={(n) => setDraft({ ...draft, spots: n })} />
            </Row>
            <Row label="ใช้ฟรี" sub="นับจากวันสมัคร">
              <Num label="ใช้ฟรี" value={draft.days} min={1} unit="วัน" onChange={(n) => setDraft({ ...draft, days: n })} />
            </Row>
            {draft.start && draft.end && draft.spots && draft.days ? (
              <p className="mt-1 text-[13px] text-fu-muted">
                ผู้ใช้จะเห็น: สมัคร {thaiShort(dayStart(draft.start))} – {thaiShort(dayStart(draft.end))} · {Number(draft.spots).toLocaleString('en-US')} คนแรก ใช้ฟรี {draft.days} วัน · เหลือ {left.toLocaleString('en-US')} สิทธิ์
              </p>
            ) : null}
          </fieldset>
          {err && <div className="mt-3"><Notice tone="negative">{err}</Notice></div>}
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="secondary" disabled={pending} onClick={() => setDraft(null)}>ยกเลิก</Button>
            <Button variant="accent" disabled={!canEdit || pending} onClick={save}>{pending ? 'กำลังบันทึก…' : 'บันทึก'}</Button>
          </div>
        </div>
      )}
    </section>
  )
}

const EMPTY_DATE: OfficialDate = { id: '', type: 'exam', day: '', note: '', confirmed: false }
const dmy = (iso?: string) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '–')

/** ตั้งค่าธุรกิจ: the numbers learners see, in four tabs; each tab saves on its own. */
export function SettingsForm({
  canEdit,
  dates,
  sets,
  pricing,
  promo,
  sessions,
  learning,
  promoTaken = {},
}: {
  promoTaken?: Record<string, number>
  canEdit: boolean
  dates: Block<OfficialDate[]>
  sets: Block<FullSetTime[]>
  pricing: Block<Pricing>
  promo: Block<PromoSetting>
  sessions: Block<SessionSetting>
  learning: Block<LearningSetting>
}) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>('ราคา')
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ tone: 'negative' | 'positive'; text: string } | null>(null)
  const [d, setD] = useState(dates.value)
  const [s, setS] = useState(sets.value)
  const [pr, setPr] = useState(pricing.value)
  const [fp, setFp] = useState(promo.value)
  const [se, setSe] = useState(sessions.value)
  const [dailyPlanSize, setDailyPlanSize] = useState<number | ''>(learning.value.dailyPlanSize)
  const [pass, setPass] = useState<Record<string, number | ''>>(() =>
    Object.fromEntries(LEARNING_SUBJECTS.map((sub) => [sub.id, learning.value.subjectPassPct?.[sub.id] ?? ''])),
  )
  const [versions, setVersions] = useState<Record<SettingKey, string | null>>({
    'official-dates': dates.version,
    'full-sets': sets.version,
    pricing: pricing.version,
    promo: promo.version,
    sessions: sessions.version,
    learning: learning.version,
    'set-rules': null,
  })
  const [editing, setEditing] = useState<{ index: number; row: OfficialDate } | null>(null)

  /** Saves one setting; true when it was stored (the app may still be unreachable). */
  function save(key: SettingKey, value: unknown, label: string, then?: (pushed: PushResult | null) => void) {
    setMsg(null)
    start(async () => {
      let res
      try {
        res = await saveSetting(key, versions[key], value)
      } catch {
        res = { ok: false as const, error: 'ส่งไม่ถึงเซิร์ฟเวอร์ ตรวจการเชื่อมต่อแล้วลองอีกครั้ง', data: undefined, pushed: null }
      }
      if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'ไม่สำเร็จ' })
      if (res.data?.version) setVersions((prev) => ({ ...prev, [key]: res.data!.version }))
      const pushed = 'pushed' in res ? res.pushed : null
      router.refresh()
      if (pushed?.state === 'error') {
        setMsg({ tone: 'negative', text: `บันทึก${label}แล้ว แต่แอปยังไม่ได้รับ (${pushed.message}) กดบันทึกอีกครั้งเพื่อส่งใหม่` })
        then?.(pushed)
        return
      }
      setMsg({ tone: 'positive', text: pushed?.state === 'sent' ? `บันทึก${label}แล้ว แอปได้รับแล้ว` : `บันทึก${label}แล้ว แอปยังไม่ได้เชื่อม ผู้เรียนยังเห็นค่าเริ่มต้น` })
      then?.(pushed)
    })
  }

  function saveUsage() {
    const subjectPassPct: Record<string, number> = { ...(learning.value.subjectPassPct ?? {}) }
    for (const sub of LEARNING_SUBJECTS) {
      const v = pass[sub.id]
      if (v === '' || v === undefined) delete subjectPassPct[sub.id]
      else subjectPassPct[sub.id] = v
    }
    save('sessions', se, 'การเข้าระบบ', (pushed) => {
      if (pushed?.state !== 'error') {
        save('learning', { dailyPlanSize: dailyPlanSize || learning.value.dailyPlanSize, subjectPassPct }, 'การใช้งาน')
      }
    })
  }

  const yearOff = pr.yearList > pr.year ? Math.round((1 - pr.year / pr.yearList) * 100) : 0
  const perDay = pr.year ? (pr.year / 365).toFixed(2) : '0'

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" className="flex gap-1 border-b border-fu-line">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cx('br-press -mb-px border-b-2 px-3.5 py-2.5 text-[15px]', tab === t ? 'border-fu-accent font-bold text-fu-ink' : 'border-transparent text-fu-muted hover:text-fu-ink')}
          >
            {t}
          </button>
        ))}
      </div>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {!canEdit && <Notice tone="warning">เฉพาะแอดมินแก้การตั้งค่าได้</Notice>}

      <div key={tab} className="br-page flex flex-col gap-4">
        {tab === 'ราคา' && (
          <>
            <Notice>ราคาใหม่ใช้กับการซื้อครั้งถัดไปเท่านั้น คนที่จ่ายแล้วได้ราคาเดิมจนหมดรอบ</Notice>
            <Section
              title="ราคาแพ็กเกจ"
              sub="ใช้ทั้งหน้าแพ็กเกจในแอป หน้า Landing และหน้าชำระเงิน"
              foot={footOf({ saved: pricing.saved, version: versions.pricing })}
              canEdit={canEdit}
              pending={pending}
              onCancel={() => setPr(pricing.value)}
              onSave={() => save('pricing', pr, 'ราคา')}
            >
              <div className="hidden grid-cols-[260px_1fr] gap-6 pb-1 text-[12px] text-fu-muted sm:grid">
                <span />
                <span className="flex gap-2">
                  <span className="w-[180px]">ราคาเต็ม (ขีดฆ่า)</span>
                  <span className="w-[180px]">ราคาที่ลูกค้าจ่าย</span>
                </span>
              </div>
              <Row label="รายเดือน" sub="ใช้ได้ 30 วัน" help="ราคาจ่ายขั้นต่ำ 10 บาท">
                <span className="w-[180px] text-fu-faint">ไม่มีราคาเต็ม</span>
                <Num label="ราคารายเดือน" value={pr.month || ''} min={10} unit="บาท" onChange={(n) => setPr((p) => ({ ...p, month: Number(n) }))} />
              </Row>
              <Row
                label="รายปี"
                sub="ใช้ได้ 365 วัน"
                help={
                  <>
                    {yearOff ? `ลด ${yearOff}% · ` : ''}≈ <b className="font-bold text-fu-muted">{perDay} บาท/วัน</b> · ราคาเต็มต้องมากกว่าราคาจ่าย
                  </>
                }
              >
                <Num label="ราคาเต็มรายปี" value={pr.yearList || ''} min={10} unit="บาท" onChange={(n) => setPr((p) => ({ ...p, yearList: Number(n) }))} />
                <Num label="ราคารายปี" value={pr.year || ''} min={10} unit="บาท" onChange={(n) => setPr((p) => ({ ...p, year: Number(n) }))} />
              </Row>
              <div className="mt-3 rounded-fu-lg border border-dashed border-fu-line-strong px-4 py-3">
                <span className="text-fu-muted">ผู้ใช้จะเห็น: </span>
                <b className="font-bold text-fu-ink">รายเดือน {pr.month} บาท</b> · <b className="font-bold text-fu-ink">รายปี {pr.year} บาท</b>{' '}
                {pr.yearList > pr.year && <s className="text-fu-faint">{pr.yearList} บาท</s>} {yearOff ? <span className="text-fu-muted">· ลด {yearOff}%</span> : null}
              </div>
            </Section>
          </>
        )}

        {tab === 'ช่วงฟรี' && (
          <>
            <PromoRuns
              list={fp.promos ?? []}
              taken={promoTaken}
              legacy={fp.promos ? null : { spots: fp.spots, days: fp.days }}
              canEdit={canEdit}
              pending={pending}
              onSave={(promos) => {
                const next = { ...fp, promos }
                save('promo', next, 'โปรใช้ฟรี', () => setFp((p) => ({ ...p, promos })))
              }}
            />
            <Section
              title="ทดลองใช้ฟรีปกติ"
              sub="ใช้เมื่อไม่มีโปร หรือสิทธิ์ของโปรเต็มแล้ว ไม่ต้องใส่บัตร"
              foot={footOf({ saved: promo.saved, version: versions.promo })}
              canEdit={canEdit}
              pending={pending}
              onCancel={() => setFp((p) => ({ ...p, trialDays: promo.value.trialDays }))}
              onSave={() => save('promo', { ...promo.value, promos: fp.promos, trialDays: fp.trialDays }, 'ทดลองใช้ฟรี')}
            >
              <Row label="ทดลองใช้ฟรี" sub="นับจากวันสมัคร">
                <Num label="วันทดลองใช้" value={fp.trialDays || ''} min={1} unit="วัน" onChange={(n) => setFp((p) => ({ ...p, trialDays: Number(n) }))} />
              </Row>
            </Section>
          </>
        )}

        {tab === 'วันสอบ' && (
          <>
            <Notice>วันที่ยังเป็นร่าง กดยืนยันเมื่อมีประกาศทางการ ปฏิทินของผู้เรียนจะเปลี่ยนตาม</Notice>
            <section className="overflow-hidden rounded-fu-xl border border-fu-line bg-fu-surface">
              <div className="flex items-start gap-3 px-5 pt-5">
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[16px] font-bold text-fu-ink">วันสอบทางการ</h2>
                    <span className="rounded-full bg-fu-sunken px-2 text-[12px] leading-5 text-fu-muted">{d.length} วัน</span>
                  </div>
                  <p className="mb-4 text-fu-muted">แสดงในปฏิทินของผู้เรียนและนับถอยหลังบนหน้าแรก</p>
                </div>
                <Button variant="secondary" disabled={!canEdit || pending} leading={<Icon name="plus" size={16} />} onClick={() => setEditing({ index: -1, row: { ...EMPTY_DATE } })}>
                  เพิ่มวัน
                </Button>
              </div>
              <table className="w-full text-left text-[14px]">
                <thead className="bg-fu-sunken text-[12px] text-fu-muted">
                  <tr>
                    <th className="py-2.5 pl-5 font-normal">รายการ</th>
                    <th className="font-normal">วันแรก</th>
                    <th className="font-normal">วันสุดท้าย</th>
                    <th className="font-normal">สถานะ</th>
                    <th className="pr-5" />
                  </tr>
                </thead>
                <tbody className="br-rows">
                  {d.map((row, i) => (
                    <tr key={`${row.id}-${i}`} className="border-t border-fu-line hover:bg-[#fbf8f6]">
                      <td className="py-3 pl-5">
                        <b className="block font-bold text-fu-ink">{row.note || '(ยังไม่มีชื่อ)'}</b>
                        <span className="font-fu-mono text-[12px] text-fu-faint">{row.id}</span>
                      </td>
                      <td>{dmy(row.day)}</td>
                      <td>{dmy(row.until)}</td>
                      <td>
                        <span className="flex items-center gap-1.5">
                          {row.confirmed ? <Badge tone="positive">ยืนยันแล้ว</Badge> : <span className="rounded-full border border-fu-line-strong px-2 py-px text-[12px] text-fu-muted">ร่าง</span>}
                          {row.source &&
                            (isSafeHttpsUrl(row.source) ? (
                              <a href={row.source} target="_blank" rel="noreferrer" className="rounded-full bg-[#eef8fe] px-2 py-0.5 text-[12px] text-[#1f5f86] underline underline-offset-2">
                                link
                              </a>
                            ) : (
                              <span className="rounded-full bg-fu-sunken px-2 py-0.5 text-[12px] text-fu-muted">link</span>
                            ))}
                        </span>
                      </td>
                      <td className="pr-5 text-right">
                        <DropdownMenu
                          trigger={
                            <button aria-label={`จัดการ ${row.note || row.id}`} disabled={!canEdit} className="br-press rounded-fu-sm p-1.5 text-fu-muted hover:bg-fu-hover">
                              <Icon name="more-horizontal" size={18} />
                            </button>
                          }
                          items={[
                            { label: 'แก้ไข', icon: 'pencil', onSelect: () => setEditing({ index: i, row: { ...row } }) },
                            { label: row.confirmed ? 'กลับเป็นร่าง' : 'ยืนยันแล้ว', icon: 'check', onSelect: () => setD((rows) => rows.map((r, j) => (j === i ? { ...r, confirmed: !r.confirmed } : r))) },
                            'separator',
                            { label: 'ลบ', icon: 'trash', danger: true, onSelect: () => setD((rows) => rows.filter((_, j) => j !== i)) },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-wrap items-center gap-2 border-t border-fu-line bg-[#fbf8f6] px-5 py-3">
                <span className="flex-1 text-[12px] text-fu-faint">{footOf({ saved: dates.saved, version: versions['official-dates'] })}</span>
                <Button variant="secondary" disabled={!canEdit || pending} onClick={() => setD(dates.value)}>
                  ยกเลิก
                </Button>
                <Button variant="accent" disabled={!canEdit || pending} onClick={() => save('official-dates', d, 'วันสอบ')}>
                  {pending ? 'กำลังบันทึก…' : 'บันทึก'}
                </Button>
              </div>
            </section>
            <Section
              title="เวลาชุดเต็ม"
              sub="เวลาที่ล็อกไว้ตอนทำข้อสอบชุดเต็ม ผู้เรียนแก้ไม่ได้"
              foot={footOf({ saved: sets.saved, version: versions['full-sets'] })}
              canEdit={canEdit}
              pending={pending}
              onCancel={() => setS(sets.value)}
              onSave={() => save('full-sets', s, 'เวลาชุดเต็ม')}
            >
              {!s.length && <p className="py-2 text-fu-muted">ยังไม่ได้ตั้งเวลา ชุดเต็มใช้เวลาเริ่มต้นของแอป</p>}
              {s.map((row, i) => (
                <Row key={row.setId || i} label={FULL_TITLE[row.setId] ?? row.setId} sub={row.confirmed ? 'ยืนยันจากประกาศแล้ว' : 'ยังไม่ยืนยันจากประกาศ'}>
                  <Num label={`นาทีของ ${row.setId}`} value={row.minutes || ''} min={1} unit="นาที" onChange={(n) => setS((rows) => rows.map((r, j) => (j === i ? { ...r, minutes: Number(n) } : r)))} />
                </Row>
              ))}
            </Section>
          </>
        )}

        {tab === 'การใช้งาน' && (
          <Section
            title="การใช้งาน"
            sub="กติกาที่ใช้กับผู้เรียนทุกคน"
            foot={footOf({ saved: learning.saved || sessions.saved, version: versions.learning ?? versions.sessions })}
            canEdit={canEdit}
            pending={pending}
            onCancel={() => {
              setSe(sessions.value)
              setDailyPlanSize(learning.value.dailyPlanSize)
              setPass(Object.fromEntries(LEARNING_SUBJECTS.map((sub) => [sub.id, learning.value.subjectPassPct?.[sub.id] ?? ''])))
            }}
            onSave={saveUsage}
          >
            <Row label="เข้าระบบพร้อมกัน" sub="เกินแล้วเครื่องเก่าสุดจะถูกออกจากระบบ" help="ใส่ 1 ถึง 20">
              <Num label="จำนวนเครื่อง" value={se.maxDevices || ''} min={1} max={20} unit="เครื่อง" onChange={(n) => setSe({ maxDevices: Number(n) })} />
            </Row>
            <Row label="แผนรายวัน" sub="จำนวนข้อในแผนวันนี้" help="ใส่ 1 ถึง 50">
              <Num label="ข้อในแผนรายวัน" value={dailyPlanSize} min={1} max={50} unit="ข้อ" onChange={setDailyPlanSize} />
            </Row>
            {LEARNING_SUBJECTS.map((sub) => (
              <Row key={sub.id} label={`เกณฑ์ผ่าน · ${sub.label}`} sub={sub.sub || undefined}>
                <Num label={`เกณฑ์ผ่าน ${sub.label}`} value={pass[sub.id] ?? ''} min={1} max={100} placeholder="60" unit="%" onChange={(n) => setPass((p) => ({ ...p, [sub.id]: n }))} />
              </Row>
            ))}
          </Section>
        )}
      </div>

      {editing && (
        <Dialog
          open
          onOpenChange={(o) => !o && setEditing(null)}
          title={editing.index < 0 ? 'เพิ่มวันสอบ' : 'แก้ไขวันสอบ'}
          description="กดบันทึกด้านล่างตารางเพื่อส่งให้แอป"
          footer={
            <>
              <Button variant="secondary" onClick={() => setEditing(null)}>
                ยกเลิก
              </Button>
              <Button
                variant="accent"
                disabled={!editing.row.id.trim() || !editing.row.note.trim() || !editing.row.day}
                onClick={() => {
                  setD((rows) => (editing.index < 0 ? [...rows, editing.row] : rows.map((r, j) => (j === editing.index ? editing.row : r))))
                  setEditing(null)
                }}
              >
                {editing.index < 0 ? 'เพิ่ม' : 'ตกลง'}
              </Button>
            </>
          }
        >
          <Input label="รายการ" value={editing.row.note} placeholder="เช่น สอบภาค ก และ ข" onChange={(e) => setEditing((x) => x && { ...x, row: { ...x.row, note: e.target.value } })} />
          <Input label="รหัส" hint="ตัวพิมพ์เล็ก a-z 0-9 และขีด ใช้อ้างอิงในแอป" value={editing.row.id} placeholder="kru-2570-exam" onChange={(e) => setEditing((x) => x && { ...x, row: { ...x.row, id: e.target.value } })} />
          <label className="flex flex-col gap-1.5 font-medium text-fu-ink">
            ประเภท
            <select
              className="h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 font-normal"
              value={editing.row.type}
              onChange={(e) => setEditing((x) => x && { ...x, row: { ...x.row, type: e.target.value as OfficialDate['type'] } })}
            >
              <option value="apply">รับสมัคร</option>
              <option value="exam">สอบ / ประกาศ</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <Input label="วันแรก" type="date" value={editing.row.day} onChange={(e) => setEditing((x) => x && { ...x, row: { ...x.row, day: e.target.value } })} />
            <Input label="วันสุดท้าย" type="date" value={editing.row.until ?? ''} onChange={(e) => setEditing((x) => x && { ...x, row: { ...x.row, until: e.target.value || undefined } })} />
          </div>
          <Input
            label="ลิงก์ประกาศทางการ"
            hint="ใส่แล้วแถวนี้มีป้าย link"
            placeholder="https://"
            value={editing.row.source ?? ''}
            onChange={(e) => setEditing((x) => x && { ...x, row: { ...x.row, source: e.target.value || undefined } })}
          />
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={editing.row.confirmed} onChange={(e) => setEditing((x) => x && { ...x, row: { ...x.row, confirmed: e.target.checked } })} /> ยืนยันจากประกาศแล้ว
          </label>
        </Dialog>
      )}
    </div>
  )
}
