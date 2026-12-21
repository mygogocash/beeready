import { requireStaff } from '@/studio/server'
import { AccountForm } from '@/studio/components/account-form'
import { PageHeader } from '@/studio/components/page'

export const metadata = { title: 'บัญชีของฉัน' }

export default async function AccountPage() {
  const { user, role } = await requireStaff()
  return (
    <>
      <PageHeader icon="user" title="บัญชีของฉัน" />
      <AccountForm name={user.name ?? ''} email={user.email} role={role} />
    </>
  )
}
