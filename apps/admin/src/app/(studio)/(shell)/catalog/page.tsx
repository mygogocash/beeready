import { sql } from '@payloadcms/db-d1-sqlite/drizzle'

import { as, requireStaff } from '@/studio/server'
import { Card, PageHeader, Table } from '@/studio/components/page'

export const metadata = { title: 'Catalog' }

const relId = (v: unknown) => (v && typeof v === 'object' ? (v as { id: number }).id : (v as number))

type Drizzle = { all: (query: unknown) => Promise<Record<string, unknown>[]> }

/** Exams, subjects and topics. Read-only here: they are imported from the app's catalog. */
export default async function CatalogPage() {
  const staff = await requireStaff()
  const drizzle = (staff.payload.db as unknown as { drizzle: Drizzle }).drizzle
  const [exams, subjects, topics, counts] = await Promise.all([
    staff.payload.find({ collection: 'exams', pagination: false, depth: 0, sort: 'examId', select: { examId: true, title: true }, ...as(staff) }),
    staff.payload.find({ collection: 'subjects', pagination: false, depth: 0, sort: 'subjectId', select: { exam: true, title: true, questionCount: true, fullMarks: true, passPct: true }, ...as(staff) }),
    staff.payload.find({ collection: 'topics', pagination: false, depth: 0, sort: 'topicId', select: { subject: true, title: true, topicId: true }, ...as(staff) }),
    drizzle.all(sql`SELECT \`topic_id\`, COUNT(*) AS \`all_count\`, SUM(CASE WHEN \`status\` = 'published' THEN 1 ELSE 0 END) AS \`published_count\` FROM \`questions\` GROUP BY \`topic_id\``),
  ])
  const perTopic = new Map<number, { all: number; published: number }>()
  for (const row of counts) {
    if (row.topic_id == null) continue
    const t = Number(row.topic_id)
    if (Number.isFinite(t)) {
      perTopic.set(t, { all: Number(row.all_count) || 0, published: Number(row.published_count) || 0 })
    }
  }
  return (
    <>
      <PageHeader title="Catalog" description="Exams, subjects and topics come from the app's catalog file and are imported with the question packs." />
      <div className="flex flex-col gap-4">
        {exams.docs.map((exam) => (
          <Card key={exam.id} title={exam.title} action={<span className="font-fu-mono text-xs text-fu-muted">{exam.examId}</span>}>
            {!subjects.docs.some((s) => relId(s.exam) === exam.id) && <p className="text-[13px] text-fu-muted">No subjects yet.</p>}
            {subjects.docs
              .filter((s) => relId(s.exam) === exam.id)
              .map((s) => {
                const rows = topics.docs.filter((t) => relId(t.subject) === s.id)
                return (
                  <div key={s.id} className="mb-4 last:mb-0">
                    <div className="mb-2 flex flex-wrap items-baseline gap-x-3 text-[13px]">
                      <span className="font-medium text-fu-ink">{s.title}</span>
                      <span className="text-fu-muted">
                        {s.questionCount} questions in the exam · full marks {s.fullMarks} · pass {s.passPct}%
                      </span>
                    </div>
                    <Table head={['Topic', 'Id', 'Questions', 'Published']}>
                      {rows.map((t) => (
                        <tr key={t.id} className="border-t border-fu-line">
                          <td className="py-2.5 pl-4 text-fu-body">{t.title}</td>
                          <td className="py-2.5 font-fu-mono text-xs text-fu-muted">{t.topicId}</td>
                          <td className="py-2.5 tabular-nums text-fu-body">{perTopic.get(t.id)?.all ?? 0}</td>
                          <td className="py-2.5 pr-4 tabular-nums text-fu-ink">{perTopic.get(t.id)?.published ?? 0}</td>
                        </tr>
                      ))}
                    </Table>
                  </div>
                )
              })}
          </Card>
        ))}
        {!exams.docs.length && <p className="text-sm text-fu-muted">The catalog is empty. Run the pack import (see ADMIN.md).</p>}
      </div>
    </>
  )
}
