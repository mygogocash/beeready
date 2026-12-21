import Link from 'next/link.js'

import { DEFAULT_SET_RULES, isSetRules, type SetRules } from '@beeready/shared'

import { as, requireStaff } from '@/studio/server'
import { Card, Notice, PageHeader, StatCard, Table } from '@/studio/components/page'
import { SetRulesForm } from '@/studio/components/set-rules-form'
import { KIND_TH, PART_TITLE, PERIODS, SUBJECTS, SUBJECT_TITLE, loadSetStats, periodLabel, periodOf, setInfo } from '@/studio/exam-sets'
import { Icon } from '@/studio/ui/icons'

export const metadata = { title: 'ข้อสอบ' }

const TABS = [
  ['sets', 'ชุดข้อสอบ'],
  ['counts', 'จำนวนในคลัง'],
  ['rules', 'ตั้งค่าการจัดชุด'],
] as const
type Tab = (typeof TABS)[number][0]
const one = (v: string | string[] | undefined) => [v].flat()[0] ?? ''

type SubjectRef = { subjectId?: string } | string | number | null | undefined
type TopicRef = { topicId?: string; title?: string } | string | number | null | undefined
const subjectIdOf = (s: SubjectRef) => (s && typeof s === 'object' ? s.subjectId ?? '' : '')
const topicOf = (t: TopicRef) => (t && typeof t === 'object' ? { id: t.topicId ?? '', title: t.title ?? '' } : { id: '', title: '' })

/** ข้อสอบ: the exam sets learners can take, the bank counts, and how sets are put together. */
export default async function QuestionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaff()
  const raw = await searchParams
  const tab: Tab = (TABS.map((t) => t[0]) as string[]).includes(one(raw.tab)) ? (one(raw.tab) as Tab) : 'sets'
  const sp = { part: one(raw.part), subject: one(raw.subject), q: one(raw.q).trim(), days: periodOf(one(raw.days)) }
  const canWrite = staff.role === 'admin' || staff.role === 'editor'
  const href = (patch: Partial<typeof sp> & { tab?: Tab }) => {
    const next = { tab: tab === 'sets' ? '' : tab, part: sp.part, subject: sp.subject, q: sp.q, days: sp.days === '30' ? '' : sp.days, ...patch }
    const p = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][])
    return p.toString() ? `/questions?${p}` : '/questions'
  }

  const [sets, questions, rulesRow] = await Promise.all([
    staff.payload.find({ collection: 'practice-sets', where: { status: { equals: 'published' } }, pagination: false, depth: 0, ...as(staff) }),
    staff.payload.find({ collection: 'questions', pagination: false, depth: 1, select: { questionId: true, subject: true, topic: true, difficulty: true, status: true }, ...as(staff) }),
    staff.payload.find({ collection: 'kru-settings', where: { key: { equals: 'set-rules' } }, limit: 1, depth: 0, ...as(staff) }),
  ])
  const saved = rulesRow.docs[0]
  const rules: SetRules = saved && isSetRules(saved.value) ? saved.value : DEFAULT_SET_RULES

  return (
    <>
      <PageHeader
        icon="file-text"
        title="ข้อสอบ"
        description="ชุดข้อสอบที่ผู้เรียนทำได้ตอนนี้ ข้อสอบทั้งคลังเก็บอยู่ที่เดิม ไม่ดึงเข้ามาทั้งหมด"
        actions={
          canWrite && (
            <Link href="/questions/new" className="br-press inline-flex h-9 items-center gap-1.5 rounded-fu-md bg-fu-accent px-3.5 text-[14px] font-medium text-white hover:bg-[#3a2216]">
              <Icon name="plus" size={16} /> เพิ่มข้อสอบ
            </Link>
          )
        }
      />
      <div role="tablist" className="mb-4 flex gap-1 border-b border-fu-line">
        {TABS.map(([t, label]) => (
          <Link key={t} role="tab" aria-selected={tab === t} href={href({ tab: t === 'sets' ? undefined : t, part: '', subject: '', q: '' })} className={`br-press -mb-px border-b-2 px-3.5 py-2.5 text-[15px] ${tab === t ? 'border-fu-accent font-bold text-fu-ink' : 'border-transparent text-fu-muted hover:text-fu-ink'}`}>
            {label}
          </Link>
        ))}
      </div>
      {tab === 'sets' && <SetsTab sets={sets.docs} sp={sp} href={href} />}
      {tab === 'counts' && <CountsTab questions={questions.docs} rules={rules} sets={sets.docs} />}
      {tab === 'rules' && <SetRulesForm canEdit={staff.role === 'admin'} value={rules} version={saved?.updatedAt ?? null} saved={!!saved} />}
    </>
  )
}

type SetDoc = { id: number | string; setId: string; title: string; questionIds: unknown }

async function SetsTab({ sets, sp, href }: { sets: SetDoc[]; sp: { part: string; subject: string; q: string; days: ReturnType<typeof periodOf> }; href: (p: Record<string, string | undefined>) => string }) {
  const stats = await loadSetStats(sp.days)
  const runs = stats.state === 'ok' ? stats.data.runs : {}
  const reports = stats.state === 'ok' ? stats.data.reports : {}
  const all = sets.map((s) => {
    const info = setInfo(s.setId)
    const ids = Array.isArray(s.questionIds) ? (s.questionIds as string[]) : []
    return {
      setId: s.setId,
      partId: info?.partId ?? '',
      kind: info?.kind ?? 'subject',
      subjectId: info?.subjectId ?? '',
      count: ids.length,
      people: runs[s.setId] ?? 0,
      reported: ids.reduce((n, id) => n + (reports[id] ?? 0), 0),
      ids,
    }
  })
  const q = sp.q.toLowerCase()
  const rows = all
    .filter((r) => (!sp.part || r.partId === sp.part) && (!sp.subject || r.subjectId === sp.subject) && (!q || r.setId.includes(q) || r.ids.some((id) => id.toLowerCase().includes(q))))
    .sort((a, b) => b.people - a.people || a.setId.localeCompare(b.setId))
  const full = all.filter((r) => r.kind === 'full')
  const subject = all.filter((r) => r.kind === 'subject')
  return (
    <>
      {stats.state === 'off' && <div className="mb-4"><Notice tone="warning">ยังไม่ได้เชื่อมแอดมินกับแอป จำนวนคนทำและแจ้งปัญหาจึงยังไม่แสดง</Notice></div>}
      {stats.state === 'error' && <div className="mb-4"><Notice tone="negative">โหลดตัวเลขจากแอปไม่ได้: {stats.message}</Notice></div>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="ชุดเต็ม" value={full.length} unit="ชุด" note={full[0] ? `${full[0].count} ข้อต่อชุด` : undefined} tone="accent" />
        <StatCard label="ชุดรายวิชา" value={subject.length} unit="ชุด" note={`${SUBJECTS.length} วิชา`} tone="honey" />
        <StatCard label="ชุดรายบท" value={0} unit="ชุด" note="รอคลังข้อสอบ" tone="neutral" />
        <StatCard label="แจ้งปัญหา" value={all.filter((r) => r.reported > 0).length} unit="ชุด" note={periodLabel(sp.days)} tone="negative" />
      </div>
      <Card title="ชุดข้อสอบ" count={`${rows.length} จาก ${all.length}`} description="เรียงตามคนทำมากสุดในช่วงเวลาที่เลือก" className="mt-4" flush>
        <form method="get" className="flex flex-wrap items-center gap-2 px-5 pb-4">
          <div className="flex h-9 overflow-hidden rounded-fu-md border border-fu-line-strong text-[14px]" role="group" aria-label="ช่วงเวลา">
            {PERIODS.map((d, i) => (
              <Link key={d} href={href({ days: d === '30' ? '' : d })} className={`flex items-center px-3 ${i ? 'border-l border-fu-line-strong' : ''} ${sp.days === d ? 'bg-fu-selected font-medium text-fu-ink' : 'text-fu-muted hover:bg-fu-hover'}`}>
                {periodLabel(d)}
              </Link>
            ))}
          </div>
          {sp.days !== '30' && <input type="hidden" name="days" value={sp.days} />}
          <select name="part" defaultValue={sp.part} aria-label="ภาค" className="h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 text-[14px] text-fu-ink">
            <option value="">ภาค: ทั้งหมด</option>
            {Object.entries(PART_TITLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select name="subject" defaultValue={sp.subject} aria-label="วิชา" className="h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 text-[14px] text-fu-ink">
            <option value="">วิชา: ทั้งหมด</option>
            {SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
          <label className="flex h-9 min-w-56 flex-1 items-center gap-2 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 focus-within:border-fu-series-2">
            <Icon name="search" size={16} className="text-fu-muted" />
            <input name="q" defaultValue={sp.q} placeholder="ค้นหารหัสชุดหรือเลขข้อ" aria-label="ค้นหา" className="w-full bg-transparent text-[14px] text-fu-ink outline-none placeholder:text-fu-faint" />
          </label>
          <button className="br-press h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-4 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">ค้นหา</button>
        </form>
        <Table bare head={['ภาค', 'ประเภท', 'วิชา', 'บทเรียน', 'รหัสชุด', 'ข้อ', 'คนทำ ↓', 'แจ้งปัญหา', '']} empty={!rows.length ? <p className="border-t border-fu-line px-5 py-8 text-center text-[14px] text-fu-muted">ไม่มีชุดที่ตรงตัวกรอง</p> : undefined}>
          {rows.map((r) => (
            <tr key={r.setId}>
              <td>{PART_TITLE[r.partId] ?? '–'}</td>
              <td>{KIND_TH[r.kind] ?? r.kind}</td>
              <td>{SUBJECT_TITLE[r.subjectId] ?? '–'}</td>
              <td>–</td>
              <td className="font-fu-mono text-[13px]">{r.setId}</td>
              <td className="tabular-nums">{r.count}</td>
              <td className="tabular-nums">{r.people.toLocaleString('en-US')}</td>
              <td className={`tabular-nums ${r.reported ? 'font-medium text-fu-negative-text' : ''}`}>{r.reported || '–'}</td>
              <td className="text-right">
                <Link href={`/questions/sets/${r.setId}`} className="br-press inline-flex h-8 items-center rounded-fu-md border border-fu-line-strong px-3 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">เปิด</Link>
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  )
}

type QDoc = { questionId?: string; subject?: SubjectRef; topic?: TopicRef; difficulty?: string | null; status?: string | null }
const MIX = ['easy', 'medium', 'hard'] as const

function CountsTab({ questions, rules, sets }: { questions: QDoc[]; rules: SetRules; sets: SetDoc[] }) {
  const pub = questions.filter((q) => q.status === 'published')
  const mixOf = (list: QDoc[]) => (list.length ? MIX.map((d) => Math.round((list.filter((q) => q.difficulty === d).length / list.length) * 100)).join(' · ') : '–')
  const perFull = Object.values(rules.perSubject).reduce((a, b) => a + b, 0)
  const bySubject = SUBJECTS.map((s) => {
    const list = questions.filter((q) => subjectIdOf(q.subject) === s.id)
    const p = list.filter((q) => q.status === 'published')
    const per = rules.perSubject[s.id] ?? 0
    return { ...s, total: list.length, published: p.length, mix: mixOf(p), per, enough: per ? Math.floor(p.length / per) : 0 }
  })
  const fullEnough = bySubject.filter((s) => s.per).reduce((m, s) => Math.min(m, s.enough), Number.POSITIVE_INFINITY)
  const short = bySubject.filter((s) => s.per).sort((a, b) => a.enough - b.enough)[0]
  const live = (kind: string, subjectId?: string) => sets.filter((x) => setInfo(x.setId)?.kind === kind && (!subjectId || setInfo(x.setId)?.subjectId === subjectId)).length
  return (
    <>
      <Notice tone="neutral">“พอทำกี่ชุด” = ข้อที่เผยแพร่แล้วหารด้วยข้อที่ใช้ต่อชุด (จากแท็บตั้งค่าการจัดชุด) · ชุดสำรอง = ชุดที่สร้างรอไว้ {rules.backups} ชุดต่อแบบ เริ่มสร้างเมื่อคลังข้อสอบมีพอ</Notice>
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatCard label="ข้อสอบทั้งหมด" value={questions.length} unit="ข้อ" note={`เผยแพร่แล้ว ${pub.length.toLocaleString('en-US')}`} tone="accent" />
        <StatCard label="ชุดเต็มไม่ซ้ำข้อ" value={Number.isFinite(fullEnough) ? fullEnough : 0} unit="ชุดต่อคน" note={short ? `ติดที่ ${short.title}` : undefined} tone="honey" />
        <StatCard label="ชุดที่ผู้เรียนทำได้ตอนนี้" value={sets.length} unit="ชุด" note="เผยแพร่แล้ว" tone="positive" />
      </div>
      <Card title="แยกตามชุดเต็มและวิชา" className="mt-4" flush>
        <Table bare head={['ชุด · วิชา', 'ข้อทั้งหมด', 'เผยแพร่แล้ว', 'ความยาก ง่าย · กลาง · ยาก (%)', 'ใช้ต่อชุด', 'พอทำกี่ชุด', 'ชุดสำรอง']}>
          <tr>
            <td className="font-medium text-fu-ink">ชุดเต็ม <span className="text-[12px] font-normal text-fu-muted">{bySubject.length} วิชา · {rules.minutes} นาที</span></td>
            <td className="tabular-nums">{questions.length}</td>
            <td className="tabular-nums">{pub.length}</td>
            <td className="tabular-nums">{mixOf(pub)}</td>
            <td className="tabular-nums">{perFull}</td>
            <td className={`tabular-nums ${fullEnough < 1 ? 'text-fu-warning-text' : ''}`}>{Number.isFinite(fullEnough) ? fullEnough : 0} ชุด</td>
            <td className="tabular-nums">{live('full')} / {rules.backups}</td>
          </tr>
          {bySubject.map((s) => (
            <tr key={s.id}>
              <td className="pl-8">{s.title} <span className="text-[12px] text-fu-muted">{s.topics.length} บท</span></td>
              <td className="tabular-nums">{s.total}</td>
              <td className="tabular-nums">{s.published}</td>
              <td className="tabular-nums">{s.mix}</td>
              <td className="tabular-nums">{s.per}</td>
              <td className={`tabular-nums ${s.enough < 1 ? 'text-fu-warning-text' : ''}`}>{s.enough} ชุด</td>
              <td className="tabular-nums">{live('subject', s.id)} / {rules.backups} <span className="text-[12px] text-fu-muted">ตัดจากชุดเต็ม</span></td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="แยกตามบทเรียน" description="บทที่มีข้อน้อยที่สุดเทียบกับที่ใช้ต่อชุด ควรเพิ่มข้อก่อน" className="mt-4" flush>
        <Table bare head={['วิชา', 'บทเรียน', 'ข้อทั้งหมด', 'เผยแพร่แล้ว', 'ความยาก (%)']}>
          {SUBJECTS.flatMap((s) =>
            s.topics.map((t) => {
              const list = questions.filter((q) => topicOf(q.topic).id === t.id)
              const p = list.filter((q) => q.status === 'published')
              return (
                <tr key={t.id}>
                  <td>{s.title}</td>
                  <td>{t.title}</td>
                  <td className={`tabular-nums ${!p.length ? 'text-fu-warning-text' : ''}`}>{list.length}</td>
                  <td className="tabular-nums">{p.length}</td>
                  <td className="tabular-nums">{mixOf(p)}</td>
                </tr>
              )
            }),
          )}
        </Table>
      </Card>
    </>
  )
}
