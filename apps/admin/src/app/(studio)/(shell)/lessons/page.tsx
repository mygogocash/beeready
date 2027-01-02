import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import Link from 'next/link.js'

import { KRU_CATALOG } from '@beeready/shared'

import { requireStaff } from '@/studio/server'
import { Card, Notice, PageHeader, StatCard, Table } from '@/studio/components/page'
import { Badge } from '@/studio/ui/badge'
import { Button } from '@/studio/ui/button'
import { Icon } from '@/studio/ui/icons'
import { loadLessonStats } from '@/studio/exam-sets'
import { PART_TITLE, PERIODS, SUBJECT_TITLE, periodLabel, periodOf } from '@/studio/exam-sets-labels'

export const metadata = { title: 'บทเรียน' }

type Search = Promise<{ part?: string; days?: string }>
type Drizzle = { all: (query: unknown) => Promise<Record<string, unknown>[]> }

/** Every catalog lesson, with its text in the CMS (if any) and how many learners opened it. */
export default async function LessonsPage({ searchParams }: { searchParams: Search }) {
  const staff = await requireStaff()
  const sp = await searchParams
  const part = sp.part ?? ''
  const days = periodOf(sp.days ?? '30')
  const href = (p: Record<string, string | undefined>) => {
    const q = new URLSearchParams()
    const next = { part, days: days === '30' ? '' : days, ...p }
    for (const [k, v] of Object.entries(next)) if (v) q.set(k, v)
    const s = q.toString()
    return s ? `/lessons?${s}` : '/lessons'
  }
  const drizzle = (staff.payload.db as unknown as { drizzle: Drizzle }).drizzle
  const [lessonRows, stats] = await Promise.all([
    drizzle.all(
      sql`SELECT \`id\`, \`lesson_id\` AS \`lessonId\`, \`status\`,
                 CASE WHEN json_valid(\`doc\`) AND json_type(\`doc\`, '$.sections') = 'array' THEN json_array_length(\`doc\`, '$.sections') ELSE 0 END AS \`sections\`,
                 CASE WHEN json_valid(\`doc\`) AND json_type(\`doc\`, '$.quiz') = 'array' THEN json_array_length(\`doc\`, '$.quiz') ELSE 0 END AS \`quiz\`
          FROM \`lessons\``,
    ),
    loadLessonStats(days),
  ])
  const reads = stats.state === 'ok' ? stats.data.reads : {}
  const stored = new Map(
    lessonRows.map((l) => [
      String(l.lessonId ?? ''),
      { id: Number(l.id), status: String(l.status ?? ''), sections: Number(l.sections) || 0, quiz: Number(l.quiz) || 0 },
    ]),
  )
  const all = KRU_CATALOG.lessons.map((info) => {
    const l = stored.get(info.id)
    return {
      info,
      id: l?.id,
      status: l ? (l.status === 'published' ? 'live' : 'draft') : 'none',
      sections: l?.sections ?? 0,
      quiz: l?.quiz ?? 0,
      readers: reads[info.id] ?? 0,
    }
  })
  const rows = all.filter((r) => !part || r.info.partId === part).sort((a, b) => b.readers - a.readers || a.info.order - b.info.order)
  const canWrite = staff.role === 'admin' || staff.role === 'editor'
  const live = all.filter((r) => r.status === 'live').length
  const draft = all.filter((r) => r.status === 'draft').length
  return (
    <>
      <PageHeader
        icon="book"
        title="บทเรียน"
        description="หน้าความรู้ แต่ละบทจบด้วยลองทำ 5 ข้อ"
        actions={
          canWrite && (
            <div className="flex gap-2">
              <Link href="/lessons/new"><Button variant="secondary"><Icon name="plus" size={15} />เพิ่มบทเรียน</Button></Link>
              <Link href="/lessons/import"><Button variant="accent"><Icon name="upload" size={15} />นำเข้าบทเรียน</Button></Link>
            </div>
          )
        }
      />
      {stats.state === 'off' && <div className="mb-4"><Notice tone="warning">ยังไม่ได้เชื่อมแอดมินกับแอป จำนวนผู้อ่านจึงยังไม่แสดง</Notice></div>}
      {stats.state === 'error' && <div className="mb-4"><Notice tone="negative">โหลดตัวเลขจากแอปไม่ได้: {stats.message}</Notice></div>}
      <div className="grid grid-cols-3 gap-3">
        <StatCard label="บทในโครงสร้างวิชา" value={all.length} unit="บท" tone="accent" />
        <StatCard label="มีเนื้อหา" value={live} unit="บท" note={draft ? `ฉบับร่าง ${draft}` : undefined} tone="positive" />
        <StatCard label="ยังไม่มีเนื้อหา" value={all.length - live - draft} unit="บท" note="เขียนตามคู่มือแล้วนำเข้า" tone="neutral" />
      </div>
      <Card title="บทเรียน" count={`${rows.length} จาก ${all.length}`} description="เรียงตามผู้อ่านมากสุดในช่วงเวลาที่เลือก" className="mt-4" flush>
        <form method="get" className="flex flex-wrap items-center gap-2 px-5 pb-4">
          <div className="flex h-9 overflow-hidden rounded-fu-md border border-fu-line-strong text-[14px]" role="group" aria-label="ช่วงเวลา">
            {PERIODS.map((d, i) => (
              <Link key={d} href={href({ days: d === '30' ? '' : d })} className={`flex items-center px-3 ${i ? 'border-l border-fu-line-strong' : ''} ${days === d ? 'bg-fu-selected font-medium text-fu-ink' : 'text-fu-muted hover:bg-fu-hover'}`}>
                {periodLabel(d)}
              </Link>
            ))}
          </div>
          {days !== '30' && <input type="hidden" name="days" value={days} />}
          <select name="part" defaultValue={part} aria-label="ภาค" className="h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-2.5 text-[14px] text-fu-ink">
            <option value="">ภาค: ทั้งหมด</option>
            {Object.entries(PART_TITLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button className="br-press h-9 rounded-fu-md border border-fu-line-strong bg-fu-surface px-4 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">กรอง</button>
        </form>
        <Table bare head={['ภาค', 'วิชา', 'บทเรียน', 'รหัสบท', 'หัวข้อ', 'ลองทำ', 'ผู้อ่าน ↓', 'สถานะ', '']} empty={!rows.length ? <p className="border-t border-fu-line px-5 py-8 text-center text-[14px] text-fu-muted">ไม่มีบทที่ตรงตัวกรอง</p> : undefined}>
          {rows.map((r) => (
            <tr key={r.info.id}>
              <td>{PART_TITLE[r.info.partId] ?? r.info.partId}</td>
              <td>{SUBJECT_TITLE[r.info.subjectId] ?? '–'}</td>
              <td>{r.info.title}</td>
              <td className="font-fu-mono text-[13px]">{r.info.id}</td>
              <td className="tabular-nums">{r.sections || '–'}</td>
              <td className="tabular-nums">{r.quiz ? `${r.quiz} ข้อ` : '–'}</td>
              <td className="tabular-nums">{r.readers.toLocaleString('en-US')}</td>
              <td>
                {r.status === 'live' && <Badge tone="positive">มีเนื้อหา</Badge>}
                {r.status === 'draft' && <Badge tone="warning">ฉบับร่าง</Badge>}
                {r.status === 'none' && <Badge tone="neutral">ยังไม่มีเนื้อหา</Badge>}
              </td>
              <td className="text-right">
                {r.id != null ? (
                  <Link href={`/lessons/${r.id}`} className="br-press inline-flex h-8 items-center rounded-fu-md border border-fu-line-strong px-3 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">เปิด</Link>
                ) : (
                  canWrite && <Link href="/lessons/import" className="br-press inline-flex h-8 items-center rounded-fu-md border border-fu-line-strong px-3 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">นำเข้า</Link>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  )
}
