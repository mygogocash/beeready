import { redirect } from 'next/navigation.js'

import { as, requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { Pager, QuestionTable } from '@/studio/components/question-table'
import type { Question } from '@/payload-types'

export const metadata = { title: 'Review queue' }

/** Questions waiting for a reviewer, oldest first. Reviewers and admins only. */
export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const staff = await requireStaff('admin', 'reviewer')
  const page = Math.max(1, Number([(await searchParams).page].flat()[0]) || 1)
  const result = await staff.payload.find({ collection: 'questions', where: { status: { equals: 'in-review' } }, sort: 'updatedAt', page, limit: 25, depth: 1, ...as(staff) })
  // A page past the end (questions published or sent back since) goes to the last page that has any.
  if (!result.docs.length && page > 1) redirect(result.totalPages > 1 ? `/review?page=${result.totalPages}` : '/review')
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
