import { requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { LessonForm } from '@/studio/components/lesson-form'

export const metadata = { title: 'เพิ่มบทเรียน' }

export default async function NewLessonPage() {
  const staff = await requireStaff('admin', 'editor')
  return (
    <>
      <PageHeader icon="book" title="เพิ่มบทเรียน" description="เริ่มเป็นฉบับร่าง แอดมินหรือผู้ตรวจเป็นคนเผยแพร่" />
      <LessonForm id={null} version={null} role={staff.role} status="draft" lessonId="" doc={{}} />
    </>
  )
}
