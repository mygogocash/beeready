import Link from 'next/link.js'
import { notFound } from 'next/navigation.js'

import type { LessonDoc } from '@beeready/shared'

import { as, requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { LessonForm } from '@/studio/components/lesson-form'
import { idOf } from '@/studio/questions'
import { Button } from '@/studio/ui/button'
import { Icon } from '@/studio/ui/icons'

export const metadata = { title: 'บทเรียน' }

export default async function LessonPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaff()
  const id = Number((await params).id)
  if (!Number.isInteger(id)) notFound()
  const lesson = await staff.payload.findByID({ collection: 'lessons', id, depth: 0, disableErrors: true, ...as(staff) })
  if (!lesson) notFound()
  const authorId = idOf(lesson.createdBy)
  const lastEditorId = idOf(lesson.lastEditedBy)
  const isAuthor = (authorId != null && authorId === staff.user.id) || (lastEditorId != null && lastEditorId === staff.user.id)
  return (
    <>
      <PageHeader title={lesson.lessonId} icon="book" description="แก้ได้ตอนเป็นฉบับร่าง แอดมินหรือผู้ตรวจเป็นคนเผยแพร่"
        actions={(staff.role === 'admin' || staff.role === 'editor') && <Link href="/lessons/import"><Button variant="secondary"><Icon name="upload" size={15} />นำเข้าฉบับใหม่</Button></Link>}
      />
      <LessonForm id={lesson.id} version={lesson.updatedAt} role={staff.role} status={lesson.status as 'draft' | 'published'} lessonId={lesson.lessonId} doc={(lesson.doc ?? {}) as Partial<LessonDoc>} isAuthor={isAuthor} />
    </>
  )
}
