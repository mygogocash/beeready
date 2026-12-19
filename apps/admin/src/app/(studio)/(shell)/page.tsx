import Link from 'next/link.js'
import type { Where } from 'payload'

import { as, requireStaff } from '@/studio/server'
import { Card, PageHeader, StatCard, Table } from '@/studio/components/page'
import { StatusBadge } from '@/studio/components/status-badge'
import { formatDate, titleOf, type Status } from '@/studio/questions'
import { Donut } from '@/studio/ui/donut'
import { EmptyState } from '@/studio/ui/empty-state'
import { RankedList } from '@/studio/ui/ranked-list'

export const metadata = { title: 'Overview' }

export default async function OverviewPage() {
  const staff = await requireStaff()
  const { payload, user, role } = staff
  const count = (where: Where) => payload.count({ collection: 'questions', where, ...as(staff) }).then((r) => r.totalDocs)

  const [drafts, inReview, published, reported, mine, queue, recent, subjects, publishedRows] = await Promise.all([
    count({ status: { equals: 'draft' } }),
    count({ status: { equals: 'in-review' } }),
    count({ status: { equals: 'published' } }),
    count({ reportedByUsers: { greater_than: 0 } }),
    count({ createdBy: { equals: user.id }, status: { equals: 'draft' } }),
    payload.find({ collection: 'questions', where: { status: { equals: 'in-review' } }, sort: 'updatedAt', limit: 6, depth: 1, ...as(staff) }),
    payload.find({ collection: 'questions', sort: '-updatedAt', limit: 6, depth: 1, ...as(staff) }),
    payload.find({ collection: 'subjects', pagination: false, depth: 0, ...as(staff) }),
    payload.find({ collection: 'questions', where: { status: { equals: 'published' } }, pagination: false, depth: 0, select: { subject: true }, ...as(staff) }),
  ])

  const perSubject = new Map<string | number, number>()
  for (const q of publishedRows.docs) {
    const id = typeof q.subject === 'object' ? q.subject?.id : q.subject
    if (id != null) perSubject.set(id, (perSubject.get(id) ?? 0) + 1)
  }
  const subjectRows = subjects.docs
    .map((s) => ({ label: s.shortTitle || s.title, value: perSubject.get(s.id) ?? 0 }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8)

  const greeting = user.name ? `Hello, ${user.name}` : 'Overview'
  const lead =
    role === 'reviewer'
      ? `${inReview} question${inReview === 1 ? '' : 's'} wait for your review.`
      : role === 'editor'
        ? `You have ${mine} draft${mine === 1 ? '' : 's'}.`
        : `${inReview} in review · ${reported} reported by learners.`

  return (
    <>
      <PageHeader title={greeting} description={lead} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Drafts" value={drafts} icon="pencil" note={role === 'editor' ? `${mine} of them yours` : 'Being written'} />
        <StatCard label="In review" value={inReview} icon="user-check" tone="warning" note="Waiting for a reviewer" />
        <StatCard label="Published" value={published} icon="check" tone="accent" note="Live in the app after export" />
        <StatCard label="Reported" value={reported} icon="flag" tone={reported ? 'negative' : undefined} note="Questions learners flagged" />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card
          title="Review queue"
          action={(staff.role === 'admin' || staff.role === 'reviewer') && <Link href="/review" className="text-[13px] font-medium text-fu-accent-text hover:underline">Open queue</Link>}
        >
          {queue.docs.length ? (
            <Table head={['Question', 'Subject', 'Waiting since', '']}>
              {queue.docs.map((q) => (
                <tr key={q.id} className="border-t border-fu-line hover:bg-fu-sunken">
                  <td className="py-3 pl-4 font-fu-mono text-xs text-fu-muted">{q.questionId}</td>
                  <td className="py-3 text-fu-body">{titleOf(q.subject)}</td>
                  <td className="py-3 text-fu-muted">{formatDate(q.updatedAt)}</td>
                  <td className="py-3 pr-4 text-right">
                    <Link href={`/questions/${q.id}`} className="text-[13px] font-medium text-fu-accent-text hover:underline">
                      Review
                    </Link>
                  </td>
                </tr>
              ))}
            </Table>
          ) : (
            <EmptyState icon="check" title="Nothing to review" description="Questions sent for review appear here, oldest first." />
          )}
        </Card>
        <Card title="Questions by status">
          <Donut
            caption="Questions"
            data={[
              { label: 'Draft', value: drafts, color: '#a6a6a6' },
              { label: 'In review', value: inReview, color: '#f3c83d' },
              { label: 'Published', value: published, color: '#fd4b23' },
            ]}
          />
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Card title="Published by subject">
          {subjectRows.length ? <RankedList rows={subjectRows} title="Subject" valueLabel="Questions" /> : <p className="text-[13px] text-fu-muted">No subjects yet.</p>}
        </Card>
        <Card title="Recently changed" action={<Link href="/questions" className="text-[13px] font-medium text-fu-accent-text hover:underline">All questions</Link>}>
          <Table head={['Question', 'Status', 'Subject', 'Changed']}>
            {recent.docs.map((q) => (
              <tr key={q.id} className="border-t border-fu-line hover:bg-fu-sunken">
                <td className="py-3 pl-4">
                  <Link href={`/questions/${q.id}`} className="font-fu-mono text-xs text-fu-ink hover:underline">
                    {q.questionId}
                  </Link>
                </td>
                <td className="py-3">
                  <StatusBadge status={q.status as Status} />
                </td>
                <td className="py-3 text-fu-body">{titleOf(q.subject)}</td>
                <td className="py-3 pr-4 text-fu-muted">{formatDate(q.updatedAt)}</td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  )
}
