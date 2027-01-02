import Link from 'next/link.js'

import { chunkedFindByIds } from '@/lib/query-chunks'
import { fetchReports, groupReports } from '@/lib/reports-feed'
import { getAdminWorkerEnv } from '@/lib/worker-admin'
import { as, requireStaff } from '@/studio/server'
import { Notice, PageHeader, Table } from '@/studio/components/page'
import { formatDate } from '@/studio/questions'
import { Badge } from '@/studio/ui/badge'
import { REASON_TH } from '@/studio/labels'

export const metadata = { title: 'แจ้งปัญหาข้อสอบ' }

/** What learners reported about questions (no user IDs), grouped by question. */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const staff = await requireStaff()
  const picked = [(await searchParams).q].flat()[0] ?? ''
  const workerEnv = await getAdminWorkerEnv()
  const feed = await fetchReports(workerEnv, undefined, staff.user.email ?? undefined)
  const groups = feed.state === 'ok' ? groupReports(feed.reports) : []
  // Link to the studio question when the id is in the CMS bank.
  const found = groups.length
    ? await chunkedFindByIds(
        (chunk) =>
          staff.payload.find({
            collection: 'questions',
            where: { questionId: { in: chunk } },
            limit: chunk.length,
            depth: 0,
            select: { questionId: true },
            ...as(staff),
          }),
        groups.map((g) => g.questionId),
      )
    : []
  const cmsId = new Map(found.map((q) => [q.questionId, q.id]))
  return (
    <>
      <PageHeader icon="flag" title="แจ้งปัญหาข้อสอบ" description="ข้อที่ผู้เรียนแจ้ง เรียงจากแจ้งมากสุด ไม่เก็บว่าใครแจ้ง เก็บไว้ 180 วัน" />
      {feed.state === 'off' && (
        <Notice tone="warning">
          ยังไม่ได้เชื่อมกับแอป ตั้งค่า REPORTS_FEED_URL และ REPORTS_READ_TOKEN ในแอดมิน และ REPORTS_READ_TOKEN ตัวเดียวกันในแอป
        </Notice>
      )}
      {feed.state === 'error' && <Notice tone="negative">โหลดรายการแจ้งไม่ได้: {feed.message}</Notice>}
      {feed.state === 'ok' && (
        <Table
          head={['รหัสข้อ', 'แจ้ง', 'เหตุผล', 'ข้อความล่าสุด', 'แจ้งล่าสุด']}
          empty={!groups.length ? <p className="border-t border-fu-line px-4 py-8 text-center text-[13px] text-fu-muted">ยังไม่มีการแจ้ง</p> : undefined}
        >
          {groups.map((g) => (
            <tr key={g.questionId} className={`border-t border-fu-line align-top${g.questionId === picked ? ' br-hl' : ''}`}>
              <td className="py-3 pl-4 font-fu-mono text-xs font-medium text-fu-ink">
                {cmsId.has(g.questionId) ? <Link href={`/questions/${cmsId.get(g.questionId)}`} className="hover:underline">{g.questionId}</Link> : g.questionId}
              </td>
              <td className="py-3 tabular-nums"><Badge tone={g.count >= 3 ? 'negative' : 'neutral'}>{g.count}</Badge></td>
              <td className="py-3 text-fu-body">{Object.entries(g.reasons).map(([r, n]) => `${REASON_TH[r] ?? r} ${n}`).join(', ')}</td>
              <td className="max-w-[360px] py-3 pr-3 text-fu-muted">
                {g.notes.slice(0, 3).map((n, i) => (
                  <p key={i} className="line-clamp-2">{n.note}</p>
                ))}
              </td>
              <td className="whitespace-nowrap py-3 pr-4 text-fu-muted">
                {Number.isFinite(g.latest) && g.latest > 0 && !Number.isNaN(new Date(g.latest).getTime()) ? formatDate(new Date(g.latest).toISOString()) : '—'}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </>
  )
}
