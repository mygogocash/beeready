import { as, requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { StaffManager } from '@/studio/components/staff-manager'
import { formatDate } from '@/studio/questions'

export const metadata = { title: 'Staff' }

export default async function StaffPage() {
  const staff = await requireStaff('admin')
  // lockUntil is a hidden auth field: ask for it here (admins only), and pass only the row fields below to the client.
  const users = await staff.payload.find({ collection: 'users', pagination: false, sort: 'email', depth: 0, showHiddenFields: true, ...as(staff) })
  const now = Date.now()
  return (
    <>
      <PageHeader
        title="Staff"
        description="Admins manage users, the catalog and exports. Editors write drafts. Reviewers approve or send back. Staff also need Cloudflare Access to reach the admin."
      />
      <StaffManager
        meId={staff.user.id}
        rows={users.docs.map((u) => ({
          id: u.id,
          email: u.email,
          name: u.name ?? '',
          role: u.role ?? 'editor',
          locked: Boolean(u.lockUntil && new Date(u.lockUntil).getTime() > now),
          created: formatDate(u.createdAt),
          createdAt: u.createdAt,
        }))}
      />
    </>
  )
}
