import { requireStaff } from '@/studio/server'
import { AccountForm } from '@/studio/components/account-form'
import { PageHeader } from '@/studio/components/page'

export const metadata = { title: 'My account' }

export default async function AccountPage() {
  const { user, role } = await requireStaff()
  return (
    <>
      <PageHeader title="My account" />
      <AccountForm name={user.name ?? ''} email={user.email} role={role} />
    </>
  )
}
