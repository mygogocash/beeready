import { notFound } from 'next/navigation.js'

import { as, requireStaff } from '@/studio/server'
import { loadCatalog } from '@/studio/catalog'
import { PageHeader } from '@/studio/components/page'
import { QuestionForm } from '@/studio/components/question-form'
import { idOf, type Status } from '@/studio/questions'
import { stemIsPlain, textFromStem } from '@/studio/stem'

export const metadata = { title: 'ข้อสอบ' }

export default async function QuestionPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaff()
  const id = Number((await params).id)
  if (!Number.isInteger(id)) notFound()
  const [q, catalog] = await Promise.all([
    staff.payload.findByID({ collection: 'questions', id, depth: 1, disableErrors: true, ...as(staff) }),
    loadCatalog(staff),
  ])
  if (!q) notFound()
  const author = q.createdBy && typeof q.createdBy === 'object' ? q.createdBy : null
  const authorId = idOf(q.createdBy)
  const lastEditorId = idOf(q.lastEditedBy)
  return (
    <>
      <PageHeader icon="file-text" title={<span className="font-fu-mono">{q.questionId}</span>} description="แก้ได้ตอนเป็นฉบับร่าง ผู้ตรวจอนุมัติหรือส่งกลับ" />
      <QuestionForm
        id={q.id}
        status={q.status as Status}
        role={staff.role}
        isAuthor={(authorId != null && authorId === staff.user.id) || (lastEditorId != null && lastEditorId === staff.user.id)}
        authorLabel={author ? author.name || author.email : authorId != null ? 'ทีมงานคนอื่น' : null}
        reported={q.reportedByUsers ?? 0}
        catalog={catalog}
        version={q.updatedAt}
        stemLocked={!stemIsPlain(q.stem)}
        tagsLocked={(q.tags ?? []).some((t) => t.tag?.includes(','))}
        initial={{
          questionId: q.questionId,
          stem: textFromStem(q.stem),
          passage: q.passage ?? '',
          table: q.table == null ? '' : JSON.stringify(q.table, null, 2),
          choices: (q.choices ?? []).map((c) => ({ text: c.text, correct: Boolean(c.correct) })),
          explanation: q.explanation ?? '',
          hint: q.hint ?? '',
          difficulty: (q.difficulty ?? 'medium') as 'easy' | 'medium' | 'hard',
          exam: idOf(q.exam) as number | null,
          subject: idOf(q.subject) as number | null,
          topic: idOf(q.topic) as number | null,
          mock: q.mock ?? '',
          tags: (q.tags ?? []).map((t) => t.tag).join(', '),
          sample: Boolean(q.sample),
        }}
      />
    </>
  )
}
