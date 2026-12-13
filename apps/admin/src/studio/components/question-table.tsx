import Link from 'next/link.js'

import { Table } from '@/studio/components/page'
import { StatusBadge } from '@/studio/components/status-badge'
import { formatDate, titleOf, type Status } from '@/studio/questions'
import { lexicalText } from '@/lib/packs'
import type { Question } from '@/payload-types'

export function QuestionTable({ rows, emptyText }: { rows: Question[]; emptyText: string }) {
  return (
    <Table
      head={['Question', 'Stem', 'Status', 'Subject', 'Topic', 'Changed']}
      empty={!rows.length ? <p className="border-t border-fu-line px-4 py-8 text-center text-[13px] text-fu-muted">{emptyText}</p> : undefined}
    >
      {rows.map((q) => (
        <tr key={q.id} className="border-t border-fu-line transition-colors hover:bg-fu-sunken">
          <td className="py-3 pl-4">
            <Link href={`/questions/${q.id}`} className="font-fu-mono text-xs font-medium text-fu-ink hover:underline">
              {q.questionId}
            </Link>
            {(q.reportedByUsers ?? 0) > 0 && <span className="ml-2 rounded-full bg-fu-negative-soft px-1.5 text-[11px] text-fu-negative-text">{q.reportedByUsers} reports</span>}
          </td>
          <td className="max-w-[360px] py-3 pr-3">
            <Link href={`/questions/${q.id}`} className="line-clamp-2 text-fu-body hover:text-fu-ink">
              {lexicalText(q.stem).replaceAll('**', '').trim()}
            </Link>
          </td>
          <td className="py-3">
            <StatusBadge status={q.status as Status} />
          </td>
          <td className="py-3 text-fu-body">{titleOf(q.subject)}</td>
          <td className="py-3 text-fu-muted">{titleOf(q.topic)}</td>
          <td className="whitespace-nowrap py-3 pr-4 text-fu-muted">{formatDate(q.updatedAt)}</td>
        </tr>
      ))}
    </Table>
  )
}

export function Pager({ page, totalPages, query }: { page: number; totalPages: number; query: Record<string, string> }) {
  if (totalPages <= 1) return null
  const href = (p: number) => '?' + new URLSearchParams({ ...query, page: String(p) }).toString()
  const btn = 'inline-flex h-8 items-center rounded-full border border-fu-line-strong bg-fu-surface px-3 text-[13px] font-medium text-fu-ink hover:bg-fu-hover'
  return (
    <div className="mt-4 flex items-center justify-between text-[13px] text-fu-muted">
      <span>
        Page {page} of {totalPages}
      </span>
      <div className="flex gap-2">
        {page > 1 && (
          <Link className={btn} href={href(page - 1)}>
            Previous
          </Link>
        )}
        {page < totalPages && (
          <Link className={btn} href={href(page + 1)}>
            Next
          </Link>
        )}
      </div>
    </div>
  )
}
