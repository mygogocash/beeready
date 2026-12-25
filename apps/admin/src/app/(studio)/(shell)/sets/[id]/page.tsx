import { notFound } from 'next/navigation.js'

import { as, requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { SetForm } from '@/studio/components/set-form'
import { idOf } from '@/studio/questions'

export const metadata = { title: 'Practice set' }

export default async function SetPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaff()
  const id = Number((await params).id)
  if (!Number.isInteger(id)) notFound()
  const set = await staff.payload.findByID({ collection: 'practice-sets', id, depth: 0, disableErrors: true, ...as(staff) })
  if (!set) notFound()
  const authorId = idOf(set.createdBy)
  const lastEditorId = idOf(set.lastEditedBy)
  const isAuthor = (authorId != null && authorId === staff.user.id) || (lastEditorId != null && lastEditorId === staff.user.id)
  return (
    <>
      <PageHeader title={set.setId} description="Edit while it is a draft; an admin or reviewer publishes." />
      <SetForm id={set.id} version={set.updatedAt} role={staff.role} status={set.status as 'draft' | 'published'} setId={set.setId} title={set.title} questionIds={Array.isArray(set.questionIds) ? (set.questionIds as string[]) : []} isAuthor={isAuthor} />
    </>
  )
}
