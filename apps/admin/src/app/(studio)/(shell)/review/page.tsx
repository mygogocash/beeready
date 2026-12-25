import { redirect } from 'next/navigation.js'

import { as, requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { Pager, QuestionTable } from '@/studio/components/question-table'
import type { Question } from '@/payload-types'

export const metadata = { title: 'ตรวจข้อสอบ' }

/** Questions waiting for a reviewer, oldest first. Reviewers and admins only. */
export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const staff = await requireStaff('admin', 'reviewer')
  const page = Math.max(1, Math.floor(Number([(await searchParams).page].flat()[0])) || 1)
  const result = await staff.payload.find({
    collection: 'questions',
    where: { status: { equals: 'in-review' } },
    sort: 'updatedAt',
    page,
    limit: 25,
    depth: 1,
    select: { questionId: true, reportedByUsers: true, stem: true, status: true, subject: true, topic: true, updatedAt: true },
    ...as(staff),
  })
  // A page past the end (questions published or sent back since) goes to the last page that has any.
  if (!result.docs.length && page > 1) redirect(result.totalPages > 1 ? `/review?page=${result.totalPages}` : '/review')
  return (
    <>
      <PageHeader
        icon="check"
        title="ตรวจข้อสอบ"
        description="เก่าสุดก่อน เปิดข้อเพื่ออนุมัติและเผยแพร่ หรือส่งกลับไปแก้ ไม่มีใครเผยแพร่ข้อที่ตัวเองเขียนได้"
      />
      <QuestionTable rows={result.docs as Question[]} emptyText="ไม่มีข้อรอตรวจ" />
      <Pager page={result.page ?? 1} totalPages={result.totalPages} query={{}} />
    </>
  )
}
