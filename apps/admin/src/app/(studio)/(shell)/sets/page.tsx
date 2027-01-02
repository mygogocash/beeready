import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import Link from 'next/link.js'

import { requireStaff } from '@/studio/server'
import { PageHeader, Table } from '@/studio/components/page'
import { Badge } from '@/studio/ui/badge'
import { Button } from '@/studio/ui/button'
import { formatDate } from '@/studio/questions'

export const metadata = { title: 'ชุดฝึก' }

type Drizzle = { all: (query: unknown) => Promise<Record<string, unknown>[]> }

export default async function SetsPage() {
  const staff = await requireStaff()
  const drizzle = (staff.payload.db as unknown as { drizzle: Drizzle }).drizzle
  const rows = await drizzle.all(
    sql`SELECT \`id\`, \`set_id\` AS \`setId\`, \`title\`, \`status\`, \`updated_at\` AS \`updatedAt\`,
               CASE WHEN json_valid(\`question_ids\`) AND json_type(\`question_ids\`) = 'array' THEN json_array_length(\`question_ids\`) ELSE 0 END AS \`questionCount\`
        FROM \`practice_sets\`
        ORDER BY \`set_id\` ASC`,
  )
  const canWrite = staff.role === 'admin' || staff.role === 'editor'
  return (
    <>
      <PageHeader icon="layers" title="ชุดฝึก" description="รายการข้อเรียงลำดับสำหรับฝึกจับเวลา" actions={canWrite && <Link href="/sets/new"><Button variant="accent">เพิ่มชุด</Button></Link>} />
      <Table
        head={['Set', 'Title', 'Questions', 'Status', 'Changed']}
        empty={!rows.length ? <p className="border-t border-fu-line px-4 py-8 text-center text-[13px] text-fu-muted">No sets yet.</p> : undefined}
      >
        {rows.map((s) => (
          <tr key={String(s.id)} className="border-t border-fu-line transition-colors hover:bg-fu-sunken">
            <td className="py-3 pl-4"><Link href={`/sets/${Number(s.id)}`} className="font-fu-mono text-xs font-medium text-fu-ink hover:underline">{String(s.setId ?? '')}</Link></td>
            <td className="py-3 text-fu-body">{String(s.title ?? '')}</td>
            <td className="py-3 text-fu-muted">{Number(s.questionCount) || 0}</td>
            <td className="py-3"><Badge tone={s.status === 'published' ? 'positive' : 'neutral'}>{String(s.status ?? '')}</Badge></td>
            <td className="whitespace-nowrap py-3 pr-4 text-fu-muted">{formatDate(String(s.updatedAt ?? ''))}</td>
          </tr>
        ))}
      </Table>
    </>
  )
}
