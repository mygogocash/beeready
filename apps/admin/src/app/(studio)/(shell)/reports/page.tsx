import Link from 'next/link.js'

import { fetchReports, groupReports } from '@/lib/reports-feed'
import { as, requireStaff } from '@/studio/server'
import { Notice, PageHeader, Table } from '@/studio/components/page'
import { formatDate } from '@/studio/questions'
import { Badge } from '@/studio/ui/badge'

export const metadata = { title: 'Reports' }

const REASON: Record<string, string> = { 'wrong-answer': 'Wrong answer', unclear: 'Unclear', typo: 'Typo', other: 'Other' }

/** What learners reported about questions (no user IDs), grouped by question. */
export default async function ReportsPage() {
  const staff = await requireStaff()
  const feed = await fetchReports(process.env as Record<string, string | undefined>)
  const groups = feed.state === 'ok' ? groupReports(feed.reports) : []
  // Link to the studio question when the id is in the CMS bank.
  const found = groups.length
    ? (await staff.payload.find({ collection: 'questions', where: { questionId: { in: groups.map((g) => g.questionId) } }, limit: groups.length, depth: 0, ...as(staff) })).docs
    : []
  const cmsId = new Map(found.map((q) => [q.questionId, q.id]))
  return (
    <>
      <PageHeader title="Reports" description="Questions learners reported, most reported first. Reports carry no learner identity and are kept 180 days." />
      {feed.state === 'off' && (
        <Notice tone="warning">
          The inbox is not connected yet. Set REPORTS_FEED_URL (the app&apos;s /api/admin/reports address) and REPORTS_READ_TOKEN on this Worker, and the same REPORTS_READ_TOKEN on the app Worker.
        </Notice>
      )}
      {feed.state === 'error' && <Notice tone="negative">Could not load reports: {feed.message}</Notice>}
      {feed.state === 'ok' && (
        <Table
          head={['Question', 'Reports', 'Reasons', 'Latest notes', 'Last report']}
          empty={!groups.length ? <p className="border-t border-fu-line px-4 py-8 text-center text-[13px] text-fu-muted">No reports.</p> : undefined}
        >
          {groups.map((g) => (
            <tr key={g.questionId} className="border-t border-fu-line align-top">
              <td className="py-3 pl-4 font-fu-mono text-xs font-medium text-fu-ink">
                {cmsId.has(g.questionId) ? <Link href={`/questions/${cmsId.get(g.questionId)}`} className="hover:underline">{g.questionId}</Link> : g.questionId}
              </td>
              <td className="py-3 tabular-nums"><Badge tone={g.count >= 3 ? 'negative' : 'neutral'}>{g.count}</Badge></td>
              <td className="py-3 text-fu-body">{Object.entries(g.reasons).map(([r, n]) => `${REASON[r] ?? r} ${n}`).join(', ')}</td>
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
