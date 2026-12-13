import { as, requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { Pager, QuestionTable } from '@/studio/components/question-table'
import type { Question } from '@/payload-types'

export const metadata = { title: 'Review queue' }

/** Questions waiting for a reviewer, oldest first. Reviewers and admins only. */
export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const staff = await requireStaff('admin', 'reviewer')
  const page = Math.max(1, Number((await searchParams).page) || 1)
  const result = await staff.payload.find({ collection: 'questions', where: { status: { equals: 'in-review' } }, sort: 'updatedAt', page, limit: 25, depth: 1, ...as(staff) })
  return (
    <>
      <PageHeader
        title="Review queue"
        description="Oldest first. Open a question to approve and publish it, or send it back to its writer. Nobody can publish a question they wrote."
      />
      <QuestionTable rows={result.docs as Question[]} emptyText="Nothing waits for review." />
      <Pager page={result.page ?? 1} totalPages={result.totalPages} query={{}} />
    </>
  )
}
