import { requireStaff } from '@/studio/server'
import { loadCatalog } from '@/studio/catalog'
import { PageHeader } from '@/studio/components/page'
import { QuestionForm } from '@/studio/components/question-form'

export const metadata = { title: 'New question' }

export default async function NewQuestionPage() {
  const staff = await requireStaff('admin', 'editor')
  const catalog = await loadCatalog(staff)
  return (
    <>
      <PageHeader title="New question" description="It starts as a draft. Send it for review when it is ready." />
      <QuestionForm
        id={null}
        status="draft"
        role={staff.role}
        isAuthor
        authorLabel={staff.user.name || staff.user.email}
        reported={0}
        catalog={catalog}
        version={null}
        initial={{
          questionId: '',
          stem: '',
          passage: '',
          table: '',
          choices: [
            { text: '', correct: false },
            { text: '', correct: false },
            { text: '', correct: false },
            { text: '', correct: false },
          ],
          explanation: '',
          hint: '',
          difficulty: 'medium',
          exam: catalog.exams.length === 1 ? catalog.exams[0].id : null,
          subject: null,
          topic: null,
          mock: '',
          tags: '',
          sample: true,
        }}
      />
    </>
  )
}
