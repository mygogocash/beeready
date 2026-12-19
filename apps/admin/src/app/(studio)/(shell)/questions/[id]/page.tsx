import { notFound } from 'next/navigation.js'

import { as, requireStaff } from '@/studio/server'
import { loadCatalog } from '@/studio/catalog'
import { PageHeader } from '@/studio/components/page'
import { QuestionForm } from '@/studio/components/question-form'
import { idOf, type Status } from '@/studio/questions'
import { stemIsPlain, textFromStem } from '@/studio/stem'

export const metadata = { title: 'Question' }

export default async function QuestionPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaff()
  const id = Number((await params).id)
  if (!Number.isInteger(id)) notFound()
  const q = await staff.payload.findByID({ collection: 'questions', id, depth: 1, disableErrors: true, ...as(staff) })
  if (!q) notFound()
  const catalog = await loadCatalog(staff)
  const author = q.createdBy && typeof q.createdBy === 'object' ? q.createdBy : null
  const authorId = idOf(q.createdBy)
  const lastEditorId = idOf(q.lastEditedBy)
  return (
    <>
      <PageHeader title={q.questionId} description="Edit while it is a draft; reviewers approve or send back." />
      <QuestionForm
        id={q.id}
        status={q.status as Status}
        role={staff.role}
        isAuthor={(authorId != null && authorId === staff.user.id) || (lastEditorId != null && lastEditorId === staff.user.id)}
        authorLabel={author ? author.name || author.email : authorId != null ? 'Another staff member' : null}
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
