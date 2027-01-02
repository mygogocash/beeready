import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import Link from 'next/link.js'

import { DEFAULT_SET_RULES, isSetRules, type SetRules } from '@beeready/shared'

import { as, requireStaff } from '@/studio/server'
import { Card, Notice, PageHeader, StatCard, Table } from '@/studio/components/page'
import { SetRulesForm } from '@/studio/components/set-rules-form'
import { loadLiveBank, loadSetStats, type LiveBank, type SetStats } from '@/studio/exam-sets'
import { KIND_TH, LESSON_TITLE, PART_TITLE, PERIODS, SUBJECTS, SUBJECT_TITLE, periodLabel, periodOf, setInfo } from '@/studio/exam-sets-labels'
import type { WorkerAdminResult } from '@/lib/worker-admin'
import { Icon } from '@/studio/ui/icons'

export const metadata = { title: 'ข้อสอบ' }

const TABS = [
  ['sets', 'ชุดข้อสอบ'],
  ['counts', 'จำนวนในคลัง'],
  ['rules', 'ตั้งค่าการจัดชุด'],
] as const
type Tab = (typeof TABS)[number][0]
const one = (v: string | string[] | undefined) => [v].flat()[0] ?? ''
const PAGE_SIZE = 50
type Drizzle = { all: (query: unknown) => Promise<Record<string, unknown>[]> }
type CountGroupRow = { subjectId: string; topicId: string; status: string; difficulty: string; count: number }

/** ข้อสอบ: the exam sets learners can take, the bank counts, and how sets are put together. */
export default async function QuestionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaff()
  const raw = await searchParams
  const tab: Tab = (TABS.map((t) => t[0]) as string[]).includes(one(raw.tab)) ? (one(raw.tab) as Tab) : 'sets'
  const sp = { part: one(raw.part), subject: one(raw.subject), q: one(raw.q).trim(), days: periodOf(one(raw.days)), page: one(raw.page) }
  const canWrite = staff.role === 'admin' || staff.role === 'editor'
  const href = (patch: Partial<typeof sp> & { tab?: Tab }) => {
    const next = { tab: tab === 'sets' ? '' : tab, part: sp.part, subject: sp.subject, q: sp.q, days: sp.days === '30' ? '' : sp.days, page: '', ...patch }
    const p = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][])
    return p.toString() ? `/questions?${p}` : '/questions'
  }

  const [rulesRow, live, stats] = await Promise.all([
    tab === 'counts' || tab === 'rules'
      ? staff.payload.find({ collection: 'kru-settings', where: { key: { equals: 'set-rules' } }, limit: 1, depth: 0, ...as(staff) })
      : Promise.resolve(null),
    tab === 'rules' ? Promise.resolve(null) : loadLiveBank(sp.days, tab === 'sets' ? sp.q : ''),
    tab === 'sets' ? loadSetStats(sp.days) : Promise.resolve(null),
  ])
  const bank = live?.state === 'ok' ? live.data : null
  const drizzle = (staff.payload.db as unknown as { drizzle: Drizzle }).drizzle
  const [sets, questionGroups] =
    tab !== 'rules' && !bank
      ? await Promise.all([
          staff.payload.find({
            collection: 'practice-sets',
            where: { status: { equals: 'published' } },
            pagination: false,
            depth: 0,
            select: tab === 'counts' ? { setId: true } : { setId: true, title: true, questionIds: true },
            ...as(staff),
          }),
          tab === 'counts'
            ? drizzle
                .all(
                  sql`SELECT s.\`subject_id\` AS \`subjectId\`,
                             t.\`topic_id\` AS \`topicId\`,
                             q.\`status\` AS \`status\`,
                             q.\`difficulty\` AS \`difficulty\`,
                             COUNT(*) AS \`count\`
                      FROM \`questions\` q
                      LEFT JOIN \`subjects\` s ON s.\`id\` = q.\`subject_id\`
                      LEFT JOIN \`topics\` t ON t.\`id\` = q.\`topic_id\`
                      GROUP BY s.\`subject_id\`, t.\`topic_id\`, q.\`status\`, q.\`difficulty\``,
                )
                .then((rows): CountGroupRow[] =>
                  rows.map((r) => ({
                    subjectId: String(r.subjectId ?? ''),
                    topicId: String(r.topicId ?? ''),
                    status: String(r.status ?? ''),
                    difficulty: String(r.difficulty ?? ''),
                    count: Number(r.count) || 0,
                  })),
                )
            : Promise.resolve(null),
        ])
      : [null, null]
  const saved = rulesRow?.docs[0]
  const rules: SetRules = saved && isSetRules(saved.value) ? saved.value : DEFAULT_SET_RULES

  return (
    <>
      <PageHeader
        icon="file-text"
        title="ข้อสอบ"
        description="ชุดข้อสอบที่ผู้เรียนทำได้ตอนนี้ อ่านสดจากแอป ข้อสอบทั้งคลังเก็บอยู่ที่เดิม ไม่ดึงเข้ามาทั้งหมด"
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
      {live?.state === 'error' && <div className="mb-4"><Notice tone="negative">โหลดคลังจากแอปไม่ได้ ({live.message}) จึงแสดงชุดในแอดมินแทน</Notice></div>}
      {tab === 'sets' && <SetsTab sets={sets?.docs ?? []} bank={bank} stats={stats!} sp={sp} href={href} />}
      {tab === 'counts' && (bank ? <LiveCountsTab bank={bank} rules={rules} /> : <CountsTab groups={questionGroups ?? []} rules={rules} sets={sets?.docs ?? []} />)}
      {tab === 'rules' && <SetRulesForm canEdit={staff.role === 'admin'} value={rules} version={saved?.updatedAt ?? null} saved={!!saved} />}
    </>
  )
}

type SetDoc = { id: number | string; setId: string; title?: string; questionIds?: unknown }

function SetsTab({
  sets,
  bank,
  stats,
  sp,
  href,
}: {
  sets: SetDoc[]
  bank: LiveBank | null
  stats: WorkerAdminResult<SetStats>
  sp: { part: string; subject: string; q: string; days: ReturnType<typeof periodOf>; page: string }
  href: (p: Record<string, string | undefined>) => string
}) {
  const runs = stats.state === 'ok' ? stats.data.runs : {}
  const reports = stats.state === 'ok' ? stats.data.reports : {}
  const matches = new Set(bank?.matches ?? [])
  const all = bank
    ? bank.sets.map((s) => ({
        setId: s.id,
        partId: s.partId,
        kind: s.kind,
        subjectId: s.subjectId ?? '',
        lessonId: s.lessonId ?? '',
        count: s.questionCount,
        people: runs[s.id] ?? 0,
        reported: bank.reported[s.id] ?? 0,
        ids: [] as string[],
      }))
    : sets.map((s) => {
    const info = setInfo(s.setId)
    const ids = Array.isArray(s.questionIds) ? (s.questionIds as string[]) : []
    return {
      setId: s.setId,
      partId: info?.partId ?? '',
      kind: info?.kind ?? 'subject',
      subjectId: info?.subjectId ?? '',
      lessonId: '',
      count: ids.length,
      people: runs[s.setId] ?? 0,
      reported: ids.reduce((n, id) => n + (reports[id] ?? 0), 0),
      ids,
    }
  })
  const q = sp.q.toLowerCase()
  const byNumber = (id: string) => id.replace(/\d+$/, (n) => n.padStart(4, '0'))
  const rows = all
    .filter((r) => (!sp.part || r.partId === sp.part) && (!sp.subject || r.subjectId === sp.subject) && (!q || r.setId.toLowerCase().includes(q) || matches.has(r.setId) || r.ids.some((id) => id.toLowerCase().includes(q))))
    .sort((a, b) => b.people - a.people || byNumber(a.setId).localeCompare(byNumber(b.setId)))
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const page = Math.min(pages, Math.max(1, Math.floor(Number(sp.page)) || 1))
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const full = all.filter((r) => r.kind === 'full')
  const subject = all.filter((r) => r.kind === 'subject')
  const lesson = all.filter((r) => r.kind === 'lesson')
  const perFull = Math.max(0, ...full.map((r) => r.count))
  return (
    <>
      {stats.state === 'off' && <div className="mb-4"><Notice tone="warning">ยังไม่ได้เชื่อมแอดมินกับแอป จำนวนคนทำและแจ้งปัญหาจึงยังไม่แสดง</Notice></div>}
      {stats.state === 'error' && <div className="mb-4"><Notice tone="negative">โหลดตัวเลขจากแอปไม่ได้: {stats.message}</Notice></div>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="ชุดเต็ม" value={full.length} unit="ชุด" note={perFull ? `สูงสุด ${perFull} ข้อต่อชุด` : undefined} tone="accent" />
        <StatCard label="ชุดรายวิชา" value={subject.length} unit="ชุด" note={`${new Set(subject.map((r) => r.subjectId)).size} วิชา`} tone="honey" />
        <StatCard label="ชุดรายบท" value={lesson.length} unit="ชุด" note={lesson.length ? undefined : 'รอคลังข้อสอบ'} tone="neutral" />
        <StatCard label="แจ้งปัญหา" value={all.filter((r) => r.reported > 0).length} unit="ชุด" note={periodLabel(sp.days)} tone="negative" />
      </div>
      <Card title="ชุดข้อสอบ" count={`${rows.length.toLocaleString('en-US')} จาก ${all.length.toLocaleString('en-US')}`} description="เรียงตามคนทำมากสุดในช่วงเวลาที่เลือก" className="mt-4" flush>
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
          {shown.map((r) => (
            <tr key={r.setId}>
              <td>{PART_TITLE[r.partId] ?? '–'}</td>
              <td>{KIND_TH[r.kind] ?? r.kind}</td>
              <td>{SUBJECT_TITLE[r.subjectId] ?? '–'}</td>
              <td>{LESSON_TITLE[r.lessonId] ?? '–'}</td>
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
        {pages > 1 && (
          <nav aria-label="หน้า" className="flex items-center justify-between border-t border-fu-line px-5 py-3 text-[14px] text-fu-muted">
            <span className="tabular-nums">หน้า {page} จาก {pages}</span>
            <span className="flex gap-2">
              {page > 1 && <Link href={href({ page: page - 1 > 1 ? String(page - 1) : '' })} className="br-press inline-flex h-8 items-center rounded-fu-md border border-fu-line-strong px-3 font-medium text-fu-ink hover:bg-fu-hover">ก่อนหน้า</Link>}
              {page < pages && <Link href={href({ page: String(page + 1) })} className="br-press inline-flex h-8 items-center rounded-fu-md border border-fu-line-strong px-3 font-medium text-fu-ink hover:bg-fu-hover">ถัดไป</Link>}
            </span>
          </nav>
        )}
      </Card>
    </>
  )
}

/** จำนวนในคลัง from the app's live bank: questions per subject and lesson, and the sets built from them. */
function LiveCountsTab({ bank, rules }: { bank: LiveBank; rules: SetRules }) {
  const perFull = Object.values(rules.perSubject).reduce((a, b) => a + b, 0)
  const liveSets = (kind: string, subjectId?: string) => bank.sets.filter((x) => x.kind === kind && (!subjectId || x.subjectId === subjectId)).length
  const bySubject = SUBJECTS.map((s) => {
    const total = bank.bySubject[s.id] ?? 0
    const per = rules.perSubject[s.id] ?? 0
    return { ...s, total, per, enough: per ? Math.floor(total / per) : 0 }
  }).filter((s) => s.total || s.per)
  const fullEnough = bySubject.filter((s) => s.per).reduce((m, s) => Math.min(m, s.enough), Number.POSITIVE_INFINITY)
  const short = bySubject.filter((s) => s.per).sort((a, b) => a.enough - b.enough)[0]
  const updated = bank.updatedAt ? new Date(bank.updatedAt).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) : null
  return (
    <>
      <Notice tone="neutral">ตัวเลขสดจากคลังในแอป{updated ? ` (อัปเดต ${updated})` : ''} · “พอทำกี่ชุด” = ข้อในคลังหารด้วยข้อที่ใช้ต่อชุด (จากแท็บตั้งค่าการจัดชุด)</Notice>
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatCard label="ข้อสอบในแอป" value={bank.totalQuestions} unit="ข้อ" note={bank.source === 'r2' ? 'คลังจริงที่ผู้เรียนใช้' : 'ชุดตัวอย่างในแอป'} tone="accent" />
        <StatCard label="ชุดเต็มไม่ซ้ำข้อ" value={Number.isFinite(fullEnough) ? fullEnough : 0} unit="ชุดต่อคน" note={short ? `ติดที่ ${short.title}` : undefined} tone="honey" />
        <StatCard label="ชุดที่ผู้เรียนทำได้ตอนนี้" value={bank.sets.length} unit="ชุด" note={`ชุดเต็ม ${liveSets('full')}`} tone="positive" />
      </div>
      <Card title="แยกตามชุดเต็มและวิชา" className="mt-4" flush>
        <Table bare head={['ชุด · วิชา', 'ข้อในคลัง', 'ใช้ต่อชุด', 'พอทำกี่ชุด', 'ชุดในแอป']}>
          <tr>
            <td className="font-medium text-fu-ink">ชุดเต็ม <span className="text-[12px] font-normal text-fu-muted">{rules.minutes} นาที</span></td>
            <td className="tabular-nums">{bank.totalQuestions.toLocaleString('en-US')}</td>
            <td className="tabular-nums">{perFull}</td>
            <td className={`tabular-nums ${fullEnough < 1 ? 'text-fu-warning-text' : ''}`}>{Number.isFinite(fullEnough) ? fullEnough : 0} ชุด</td>
            <td className="tabular-nums">{liveSets('full')}</td>
          </tr>
          {bySubject.map((s) => (
            <tr key={s.id}>
              <td className="pl-8">{s.title} <span className="text-[12px] text-fu-muted">{PART_TITLE[s.partId]}</span></td>
              <td className="tabular-nums">{s.total.toLocaleString('en-US')}</td>
              <td className="tabular-nums">{s.per || '–'}</td>
              <td className={`tabular-nums ${s.per && s.enough < 1 ? 'text-fu-warning-text' : ''}`}>{s.per ? `${s.enough} ชุด` : '–'}</td>
              <td className="tabular-nums">{liveSets('subject', s.id)}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="แยกตามบทเรียน" description="บทที่มีข้อน้อยที่สุดควรเพิ่มข้อก่อน" className="mt-4" flush>
        <Table bare head={['วิชา', 'บทเรียน', 'ข้อในคลัง']}>
          {SUBJECTS.filter((s) => bank.bySubject[s.id]).flatMap((s) =>
            s.topics.map((t) => {
              const n = bank.byTopic[t.id] ?? 0
              return (
                <tr key={t.id}>
                  <td>{s.title}</td>
                  <td>{t.title}</td>
                  <td className={`tabular-nums ${!n ? 'text-fu-warning-text' : ''}`}>{n.toLocaleString('en-US')}</td>
                </tr>
              )
            }),
          )}
        </Table>
      </Card>
    </>
  )
}

const MIX = ['easy', 'medium', 'hard'] as const
type Bucket = { total: number; published: number; easy: number; medium: number; hard: number }
const emptyBucket = (): Bucket => ({ total: 0, published: 0, easy: 0, medium: 0, hard: 0 })
const mixOf = (b: Bucket) => (b.published ? MIX.map((d) => Math.round((b[d] / b.published) * 100)).join(' · ') : '–')

function CountsTab({ groups, rules, sets }: { groups: CountGroupRow[]; rules: SetRules; sets: SetDoc[] }) {
  const allPub = emptyBucket()
  const subBuckets = new Map<string, Bucket>()
  const topicBuckets = new Map<string, Bucket>()
  const bump = (map: Map<string, Bucket>, key: string, g: CountGroupRow) => {
    if (!key) return
    let b = map.get(key)
    if (!b) {
      b = emptyBucket()
      map.set(key, b)
    }
    b.total += g.count
    if (g.status === 'published') {
      b.published += g.count
      if (g.difficulty === 'easy' || g.difficulty === 'medium' || g.difficulty === 'hard') b[g.difficulty] += g.count
    }
  }
  for (const g of groups) {
    allPub.total += g.count
    if (g.status === 'published') {
      allPub.published += g.count
      if (g.difficulty === 'easy' || g.difficulty === 'medium' || g.difficulty === 'hard') allPub[g.difficulty] += g.count
    }
    bump(subBuckets, g.subjectId, g)
    bump(topicBuckets, g.topicId, g)
  }
  const perFull = Object.values(rules.perSubject).reduce((a, b) => a + b, 0)
  const bySubject = SUBJECTS.map((s) => {
    const b = subBuckets.get(s.id) ?? emptyBucket()
    const per = rules.perSubject[s.id] ?? 0
    return { ...s, total: b.total, published: b.published, mix: mixOf(b), per, enough: per ? Math.floor(b.published / per) : 0 }
  })
  const fullEnough = bySubject.filter((s) => s.per).reduce((m, s) => Math.min(m, s.enough), Number.POSITIVE_INFINITY)
  const short = bySubject.filter((s) => s.per).sort((a, b) => a.enough - b.enough)[0]
  let liveFull = 0
  const liveBySubject = new Map<string, number>()
  for (const x of sets) {
    const info = setInfo(x.setId)
    if (info?.kind === 'full') liveFull++
    else if (info?.kind === 'subject' && info.subjectId) liveBySubject.set(info.subjectId, (liveBySubject.get(info.subjectId) ?? 0) + 1)
  }
  return (
    <>
      <Notice tone="neutral">“พอทำกี่ชุด” = ข้อที่เผยแพร่แล้วหารด้วยข้อที่ใช้ต่อชุด (จากแท็บตั้งค่าการจัดชุด) · ชุดสำรอง = ชุดที่สร้างรอไว้ {rules.backups} ชุดต่อแบบ เริ่มสร้างเมื่อคลังข้อสอบมีพอ</Notice>
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatCard label="ข้อสอบทั้งหมด" value={allPub.total} unit="ข้อ" note={`เผยแพร่แล้ว ${allPub.published.toLocaleString('en-US')}`} tone="accent" />
        <StatCard label="ชุดเต็มไม่ซ้ำข้อ" value={Number.isFinite(fullEnough) ? fullEnough : 0} unit="ชุดต่อคน" note={short ? `ติดที่ ${short.title}` : undefined} tone="honey" />
        <StatCard label="ชุดที่ผู้เรียนทำได้ตอนนี้" value={sets.length} unit="ชุด" note="เผยแพร่แล้ว" tone="positive" />
      </div>
      <Card title="แยกตามชุดเต็มและวิชา" className="mt-4" flush>
        <Table bare head={['ชุด · วิชา', 'ข้อทั้งหมด', 'เผยแพร่แล้ว', 'ความยาก ง่าย · กลาง · ยาก (%)', 'ใช้ต่อชุด', 'พอทำกี่ชุด', 'ชุดสำรอง']}>
          <tr>
            <td className="font-medium text-fu-ink">ชุดเต็ม <span className="text-[12px] font-normal text-fu-muted">{bySubject.length} วิชา · {rules.minutes} นาที</span></td>
            <td className="tabular-nums">{allPub.total}</td>
            <td className="tabular-nums">{allPub.published}</td>
            <td className="tabular-nums">{mixOf(allPub)}</td>
            <td className="tabular-nums">{perFull}</td>
            <td className={`tabular-nums ${fullEnough < 1 ? 'text-fu-warning-text' : ''}`}>{Number.isFinite(fullEnough) ? fullEnough : 0} ชุด</td>
            <td className="tabular-nums">{liveFull} / {rules.backups}</td>
          </tr>
          {bySubject.map((s) => (
            <tr key={s.id}>
              <td className="pl-8">{s.title} <span className="text-[12px] text-fu-muted">{s.topics.length} บท</span></td>
              <td className="tabular-nums">{s.total}</td>
              <td className="tabular-nums">{s.published}</td>
              <td className="tabular-nums">{s.mix}</td>
              <td className="tabular-nums">{s.per}</td>
              <td className={`tabular-nums ${s.enough < 1 ? 'text-fu-warning-text' : ''}`}>{s.enough} ชุด</td>
              <td className="tabular-nums">{liveBySubject.get(s.id) ?? 0} / {rules.backups} <span className="text-[12px] text-fu-muted">ตัดจากชุดเต็ม</span></td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="แยกตามบทเรียน" description="บทที่มีข้อน้อยที่สุดเทียบกับที่ใช้ต่อชุด ควรเพิ่มข้อก่อน" className="mt-4" flush>
        <Table bare head={['วิชา', 'บทเรียน', 'ข้อทั้งหมด', 'เผยแพร่แล้ว', 'ความยาก (%)']}>
          {SUBJECTS.flatMap((s) =>
            s.topics.map((t) => {
              const b = topicBuckets.get(t.id) ?? emptyBucket()
              return (
                <tr key={t.id}>
                  <td>{s.title}</td>
                  <td>{t.title}</td>
                  <td className={`tabular-nums ${!b.published ? 'text-fu-warning-text' : ''}`}>{b.total}</td>
                  <td className="tabular-nums">{b.published}</td>
                  <td className="tabular-nums">{mixOf(b)}</td>
                </tr>
              )
            }),
          )}
        </Table>
      </Card>
    </>
  )
}
