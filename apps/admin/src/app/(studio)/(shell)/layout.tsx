import type { ReactNode } from 'react'

import { requireStaff } from '@/studio/server'
import { ShellFrame } from '@/studio/components/shell-frame'
import type { NavGroup } from '@/studio/components/sidebar'

export const dynamic = 'force-dynamic'

export default async function ShellLayout({ children }: { children: ReactNode }) {
  const staff = await requireStaff()
  const { payload, user, role } = staff
  const count = (status: string, extra: object = {}) =>
    payload.count({ collection: 'questions', where: { status: { equals: status }, ...extra }, user, overrideAccess: false }).then((r) => r.totalDocs)
  const [inReview, myDrafts] = await Promise.all([count('in-review'), count('draft', { createdBy: { equals: user.id } })])

  const groups: NavGroup[] = [
    {
      group: 'Content',
      items: [
        { href: '/', label: 'Overview', icon: 'home' },
        { href: '/questions', label: 'Questions', icon: 'invoice', badge: role === 'editor' ? myDrafts : undefined },
        ...(role !== 'editor' ? [{ href: '/review', label: 'Review queue', icon: 'user-check' as const, badge: inReview }] : []),
        { href: '/lessons', label: 'Lessons', icon: 'book' },
        { href: '/sets', label: 'Practice sets', icon: 'invoice' },
        { href: '/reports', label: 'Reports', icon: 'bell' },
        { href: '/catalog', label: 'Catalog', icon: 'book' },
        { href: '/media', label: 'Media', icon: 'image' },
      ],
    },
    {
      group: 'Workspace',
      items: [
        ...(role === 'admin'
          ? [
              { href: '/users', label: 'Staff', icon: 'users' as const },
              { href: '/export', label: 'Export packs', icon: 'download' as const },
              { href: '/payments', label: 'Payments', icon: 'wallet' as const },
            ]
          : []),
        { href: '/settings', label: 'Exam settings', icon: 'sliders' },
        { href: '/account', label: 'My account', icon: 'user' },
      ],
    },
  ]
  return (
    <ShellFrame groups={groups} me={{ name: user.name ?? '', email: user.email, role }}>
      {children}
    </ShellFrame>
  )
}
