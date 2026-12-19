import { requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { LessonForm } from '@/studio/components/lesson-form'

export const metadata = { title: 'New lesson' }

export default async function NewLessonPage() {
  const staff = await requireStaff('admin', 'editor')
  return (
    <>
      <PageHeader title="New lesson" description="It starts as a draft. An admin or reviewer publishes it." />
      <LessonForm id={null} version={null} role={staff.role} status="draft" lessonId="" doc={{}} />
    </>
  )
}
