import { KRU_CATALOG } from '@beeready/shared'

import { as, requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { LessonImport, type StoredLesson } from '@/studio/components/lesson-import'

export const metadata = { title: 'นำเข้าบทเรียน' }

/** Imports a whole lesson written elsewhere as one JSON file (the lesson guide's format). */
export default async function ImportLessonPage() {
  const staff = await requireStaff('admin', 'editor')
  const found = await staff.payload.find({ collection: 'lessons', pagination: false, depth: 0, select: { lessonId: true, status: true, updatedAt: true, doc: true }, ...as(staff) })
  const stored: StoredLesson[] = found.docs.map((l) => ({
    id: l.id,
    version: l.updatedAt,
    lessonId: l.lessonId,
    status: l.status === 'published' ? 'published' : 'draft',
    docVersion: Number((l.doc as { version?: unknown } | null)?.version) || 0,
  }))
  const catalog = KRU_CATALOG.lessons.map((l) => ({ id: l.id, title: l.title }))
  return (
    <>
      <PageHeader icon="book" title="นำเข้าบทเรียน" description="เขียนบทเต็มเป็นไฟล์เดียวตามคู่มือ แล้วนำเข้าที่นี่ ระบบตรวจไฟล์ก่อนบันทึก" />
      <LessonImport role={staff.role} stored={stored} catalog={catalog} />
    </>
  )
}
