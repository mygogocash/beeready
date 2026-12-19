import Link from 'next/link.js'

import { as, requireStaff } from '@/studio/server'
import { PageHeader, Table } from '@/studio/components/page'
import { Badge } from '@/studio/ui/badge'
import { Button } from '@/studio/ui/button'
import { formatDate } from '@/studio/questions'

export const metadata = { title: 'Practice sets' }

export default async function SetsPage() {
  const staff = await requireStaff()
  const sets = await staff.payload.find({ collection: 'practice-sets', sort: 'setId', pagination: false, depth: 0, ...as(staff) })
  const canWrite = staff.role === 'admin' || staff.role === 'editor'
  return (
    <>
      <PageHeader title="Practice sets" description="Ordered lists of questions for timed practice." actions={canWrite && <Link href="/sets/new"><Button variant="accent">New set</Button></Link>} />
      <Table
        head={['Set', 'Title', 'Questions', 'Status', 'Changed']}
        empty={!sets.docs.length ? <p className="border-t border-fu-line px-4 py-8 text-center text-[13px] text-fu-muted">No sets yet.</p> : undefined}
      >
        {sets.docs.map((s) => (
          <tr key={s.id} className="border-t border-fu-line transition-colors hover:bg-fu-sunken">
            <td className="py-3 pl-4"><Link href={`/sets/${s.id}`} className="font-fu-mono text-xs font-medium text-fu-ink hover:underline">{s.setId}</Link></td>
            <td className="py-3 text-fu-body">{s.title}</td>
            <td className="py-3 text-fu-muted">{Array.isArray(s.questionIds) ? s.questionIds.length : 0}</td>
            <td className="py-3"><Badge tone={s.status === 'published' ? 'positive' : 'neutral'}>{s.status}</Badge></td>
            <td className="whitespace-nowrap py-3 pr-4 text-fu-muted">{formatDate(s.updatedAt)}</td>
          </tr>
        ))}
      </Table>
    </>
  )
}
