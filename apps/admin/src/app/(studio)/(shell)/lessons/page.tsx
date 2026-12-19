import Link from 'next/link.js'

import { as, requireStaff } from '@/studio/server'
import { PageHeader, Table } from '@/studio/components/page'
import { Badge } from '@/studio/ui/badge'
import { Button } from '@/studio/ui/button'
import { formatDate } from '@/studio/questions'

export const metadata = { title: 'Lessons' }

export default async function LessonsPage() {
  const staff = await requireStaff()
  const lessons = await staff.payload.find({ collection: 'lessons', sort: 'lessonId', pagination: false, depth: 0, ...as(staff) })
  const canWrite = staff.role === 'admin' || staff.role === 'editor'
  return (
    <>
      <PageHeader
        title="Lessons"
        description="The knowledge pages. Each ends with a 5-question quiz."
        actions={canWrite && <Link href="/lessons/new"><Button variant="accent">New lesson</Button></Link>}
      />
      <Table
        head={['Lesson', 'Title', 'Status', 'Changed']}
        empty={!lessons.docs.length ? <p className="border-t border-fu-line px-4 py-8 text-center text-[13px] text-fu-muted">No lessons yet.</p> : undefined}
      >
        {lessons.docs.map((l) => (
          <tr key={l.id} className="border-t border-fu-line transition-colors hover:bg-fu-sunken">
            <td className="py-3 pl-4"><Link href={`/lessons/${l.id}`} className="font-fu-mono text-xs font-medium text-fu-ink hover:underline">{l.lessonId}</Link></td>
            <td className="py-3 text-fu-body">{(l.doc as { title?: string } | null)?.title ?? ''}</td>
            <td className="py-3"><Badge tone={l.status === 'published' ? 'positive' : 'neutral'}>{l.status}</Badge></td>
            <td className="whitespace-nowrap py-3 pr-4 text-fu-muted">{formatDate(l.updatedAt)}</td>
          </tr>
        ))}
      </Table>
    </>
  )
}
