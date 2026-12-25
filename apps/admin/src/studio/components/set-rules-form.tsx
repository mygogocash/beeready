'use client'
import { useRouter } from 'next/navigation.js'
import { type ReactNode, useState, useTransition } from 'react'

import type { SetRules } from '@beeready/shared'

import { saveSetting } from '@/studio/actions/content'
import { Notice } from '@/studio/components/page'
import { SUBJECTS } from '@/studio/exam-sets-labels'
import { formatDate } from '@/studio/questions'
import { Button } from '@/studio/ui/button'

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

function Num({ value, onChange, unit, label, min = 0, max }: { value: number; onChange: (n: number) => void; unit: string; label: string; min?: number; max?: number }) {
  return (
    <span className="flex items-center gap-2">
      <input
        aria-label={label}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => onChange(Math.floor(Number(e.target.value)))}
        className="h-9 w-20 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 text-right text-[14px] text-fu-ink outline-none focus:border-fu-series-2 focus:shadow-[0_0_0_3px_#d6effc]"
      />
      <span className="text-fu-muted">{unit}</span>
    </span>
  )
}

function Card({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <section className="rounded-fu-xl border border-fu-line bg-fu-surface px-6 py-5">
      <h2 className="text-[16px] font-bold text-fu-ink">{title}</h2>
      <p className="text-fu-muted">{sub}</p>
      <div className="mt-2">{children}</div>
    </section>
  )
}

/** ข้อสอบ · ตั้งค่าการจัดชุด (frame b1d_set_rules): saved now, used by the set builder once the bank is big enough. */
export function SetRulesForm({ value, version, saved, canEdit }: { value: SetRules; version: string | null; saved: boolean; canEdit: boolean }) {
  const router = useRouter()
  const [r, setR] = useState<SetRules>(value)
  const [ver, setVer] = useState(version)
  const [msg, setMsg] = useState<{ tone: 'positive' | 'negative'; text: string } | null>(null)
  const [pending, start] = useTransition()
  const set = (patch: Partial<SetRules>) => setR((x) => ({ ...x, ...patch }))
  const sittingTotal = SUBJECTS.reduce((a, s) => a + (r.sittingMinutes?.[s.id] ?? 0), 0)
  // The total time is always the sum of the sittings, so the two never disagree.
  const setSitting = (id: string, n: number) => {
    const next = { ...(r.sittingMinutes ?? {}), [id]: n }
    setR((x) => ({ ...x, sittingMinutes: next, minutes: SUBJECTS.reduce((a, s) => a + (next[s.id] ?? 0), 0) || x.minutes }))
  }
  const total = Object.values(r.perSubject).reduce((a, b) => a + (b || 0), 0)
  const mixSum = r.mix[0] + r.mix[1] + r.mix[2]
  const save = () =>
    start(async () => {
      setMsg(null)
      let res
      try {
        res = await saveSetting('set-rules', ver, r)
      } catch {
        res = { ok: false as const, error: 'ส่งไม่ถึงเซิร์ฟเวอร์ ตรวจการเชื่อมต่อแล้วลองอีกครั้ง', data: undefined, pushed: null }
      }
      if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'บันทึกไม่ได้' })
      if (res.data?.version) setVer(res.data.version)
      router.refresh()
      const pushed = 'pushed' in res ? res.pushed : null
      if (pushed?.state === 'error') {
        return setMsg({ tone: 'negative', text: `บันทึกการจัดชุดแล้ว แต่แอปยังไม่ได้รับ (${pushed.message}) กดบันทึกอีกครั้งเพื่อส่งใหม่` })
      }
      setMsg({ tone: 'positive', text: 'บันทึกการจัดชุดแล้ว' })
    })
  return (
    <fieldset disabled={!canEdit || pending} className="flex flex-col gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Card title="ชุดเต็ม" sub="ใช้กับทุกชุดเต็ม ทั้งชุดคงที่และชุดที่สร้างให้แต่ละคน">
        <Row label="เวลาทำ" sub="สอบแยก 3 รอบ เหมือนสนามสอบจริง" help={`รวม ${sittingTotal} นาที (${total} ข้อ × 2 คะแนน = ${total * 2} คะแนน)`}>
          {SUBJECTS.map((s) => (
            <span key={s.id} className="flex items-center gap-2">
              <span className="text-fu-ink">{s.title}</span>
              <Num label={`เวลา ${s.title}`} value={r.sittingMinutes?.[s.id] ?? 0} min={1} unit="นาที" onChange={(n) => setSitting(s.id, n)} />
            </span>
          ))}
        </Row>
        <Row label="ข้อต่อวิชา" sub="แต่ละชุดมีกี่ข้อจากวิชาไหน" help={`รวม ${total} ข้อต่อชุด`}>
          {SUBJECTS.map((s) => (
            <span key={s.id} className="flex items-center gap-2">
              <span className="text-fu-ink">{s.title}</span>
              <Num label={s.title} value={r.perSubject[s.id] ?? 0} unit="ข้อ" onChange={(n) => set({ perSubject: { ...r.perSubject, [s.id]: n } })} />
            </span>
          ))}
        </Row>
        <Row label="ข้อต่อบท" sub="แบ่งข้อของวิชาให้แต่ละบท">
          {(['bank', 'manual'] as const).map((k) => (
            <label key={k} className="flex items-center gap-1.5 text-fu-ink">
              <input type="radio" name="perLesson" checked={r.perLesson === k} onChange={() => set({ perLesson: k })} className="accent-[var(--fu-accent)]" />
              {k === 'bank' ? 'ตามจำนวนข้อในคลัง' : 'กำหนดเอง'}
            </label>
          ))}
        </Row>
        <Row label="ความยาก" sub="สัดส่วนในแต่ละชุด" help={mixSum === 100 ? undefined : <span className="text-fu-negative-text">รวมต้องได้ 100% (ตอนนี้ {mixSum}%)</span>}>
          {(['ง่าย', 'กลาง', 'ยาก'] as const).map((label, i) => (
            <span key={label} className="flex items-center gap-2">
              <span className="text-fu-ink">{label}</span>
              <Num label={label} value={r.mix[i]!} max={100} unit="%" onChange={(n) => set({ mix: r.mix.map((x, j) => (j === i ? n : x)) as SetRules['mix'] })} />
            </span>
          ))}
        </Row>
        <Row label="ชุดรายวิชา" sub="ตัดจากชุดเต็มเสมอ">
          <span className="text-fu-muted">ตัดชุดเต็มทุกชุดเป็น {SUBJECTS.length} ชุดรายวิชาอัตโนมัติ</span>
        </Row>
      </Card>
      <Card title="ชุดคงที่ แล้วสร้างให้แต่ละคน" sub="ทุกคนเริ่มด้วยชุดเดียวกัน ทำครบแล้วระบบสร้างชุดใหม่จากข้อที่ยังไม่เคยทำ">
        <Row label="ชุดคงที่" sub="ทุกคนได้ข้อเดียวกัน เทียบคะแนนกันได้" help="คุณตรวจทุกข้อก่อนเผยแพร่">
          <Num label="ชุดคงที่" value={r.fixedSets} unit="ชุด" onChange={(n) => set({ fixedSets: n })} />
        </Row>
        <Row label="ชุดสำรอง" sub="สร้างรอไว้ต่อแบบ ใช้ไปแล้วเติมให้ครบ">
          <Num label="ชุดสำรอง" value={r.backups} min={1} unit="ชุด" onChange={(n) => set({ backups: n })} />
        </Row>
        <Row label="ชุดที่สร้างให้แต่ละคน" sub="เริ่มหลังทำชุดคงที่ครบ">
          <label className="flex items-center gap-1.5 text-fu-ink">
            <input type="checkbox" checked={r.perLearner} onChange={(e) => set({ perLearner: e.target.checked })} className="size-4 accent-[var(--fu-accent)]" />
            เปิดอยู่
          </label>
        </Row>
        <Row label="ข้อคล้ายกัน" sub="ข้อจากต้นแบบเดียวกัน">
          <Num label="ข้อคล้ายกันต่อชุด" value={r.maxPerOrigin} min={1} unit="ข้อต่อชุด สูงสุด" onChange={(n) => set({ maxPerOrigin: n })} />
        </Row>
        <Row label="ข้อที่เคยทำกลับมาได้" sub="เมื่อข้อใหม่หมด" help="ข้อที่ทำนานที่สุดกลับมาก่อน">
          <Num label="วันหลังทำครั้งก่อน" value={r.repeatAfterDays} min={1} unit="วันหลังทำครั้งก่อน" onChange={(n) => set({ repeatAfterDays: n })} />
        </Row>
        <Row label="เน้นวิชาที่อ่อน" sub="จากคะแนนของผู้เรียนคนนั้น" help={`ข้อต่อวิชายังรวม ${total} ข้อ`}>
          <Num label="% ของชุด" value={r.weakTiltPct} max={50} unit="% ของชุด" onChange={(n) => set({ weakTiltPct: n })} />
        </Row>
      </Card>
      <div className="flex items-center gap-2">
        <span className="flex-1 text-[12px] text-fu-faint">{saved && ver ? `บันทึกล่าสุด ${formatDate(ver)}` : 'ยังไม่เคยบันทึก · ใช้ค่าเริ่มต้น'}</span>
        <Button variant="secondary" onClick={() => setR(value)}>ยกเลิก</Button>
        <Button variant="accent" disabled={!canEdit || pending || mixSum !== 100} onClick={save}>{pending ? 'กำลังบันทึก…' : 'บันทึก'}</Button>
      </div>
    </fieldset>
  )
}
