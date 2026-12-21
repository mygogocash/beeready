import Link from 'next/link.js'

import { as, requireStaff } from '@/studio/server'
import { PageHeader, Table } from '@/studio/components/page'
import { Badge } from '@/studio/ui/badge'
import { Button } from '@/studio/ui/button'
import { formatDate } from '@/studio/questions'
import { Icon } from '@/studio/ui/icons'

export const metadata = { title: 'บทเรียน' }

export default async function LessonsPage() {
  const staff = await requireStaff()
  const lessons = await staff.payload.find({ collection: 'lessons', sort: 'lessonId', pagination: false, depth: 0, ...as(staff) })
  const canWrite = staff.role === 'admin' || staff.role === 'editor'
  return (
    <>
      <PageHeader
        icon="book"
        title="บทเรียน"
        description="หน้าความรู้ แต่ละบทจบด้วยลองทำ 5 ข้อ"
        actions={canWrite && <Link href="/lessons/new"><Button variant="accent"><Icon name="plus" size={15} />เพิ่มบทเรียน</Button></Link>}
      />
      <Table
        head={['รหัสบท', 'ชื่อบท', 'สถานะ', 'แก้ไขล่าสุด']}
        empty={!lessons.docs.length ? <p className="border-t border-fu-line px-4 py-8 text-center text-[13px] text-fu-muted">ยังไม่มีบทเรียน</p> : undefined}
      >
        {lessons.docs.map((l) => (
          <tr key={l.id} className="border-t border-fu-line">
            <td className="py-3 pl-4"><Link href={`/lessons/${l.id}`} className="font-fu-mono text-xs font-medium text-fu-ink hover:underline">{l.lessonId}</Link></td>
            <td className="py-3 text-fu-body">{(l.doc as { title?: string } | null)?.title ?? ''}</td>
            <td className="py-3"><Badge tone={l.status === 'published' ? 'positive' : 'neutral'}>{l.status === 'published' ? 'เผยแพร่แล้ว' : 'ฉบับร่าง'}</Badge></td>
            <td className="whitespace-nowrap py-3 pr-4 text-fu-muted">{formatDate(l.updatedAt)}</td>
          </tr>
        ))}
      </Table>
    </>
  )
}
