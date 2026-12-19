import { requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { SetForm } from '@/studio/components/set-form'

export const metadata = { title: 'New practice set' }

export default async function NewSetPage() {
  const staff = await requireStaff('admin', 'editor')
  return (
    <>
      <PageHeader title="New practice set" description="It starts as a draft. An admin or reviewer publishes it." />
      <SetForm id={null} version={null} role={staff.role} status="draft" setId="" title="" questionIds={[]} />
    </>
  )
}
