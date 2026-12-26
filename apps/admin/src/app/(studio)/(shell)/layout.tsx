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
  const inReview = role !== 'editor' ? await count('in-review') : undefined
  const myDrafts = role === 'editor' ? await count('draft', { createdBy: { equals: user.id } }) : undefined

  const isAdmin = role === 'admin'
  const groups: NavGroup[] = [
    { group: '', items: [{ href: '/', label: 'ภาพรวม', icon: 'home' }, ...(isAdmin ? [{ href: '/insights', label: 'อินไซต์', icon: 'chart' as const }] : [])] },
    {
      group: 'เนื้อหา',
      items: [
        { href: '/questions', label: 'ข้อสอบ', icon: 'file-text', badge: role === 'editor' ? myDrafts : undefined },
        ...(role !== 'editor' ? [{ href: '/review', label: 'ตรวจข้อสอบ', icon: 'user-check' as const, badge: inReview }] : []),
        { href: '/lessons', label: 'บทเรียน', icon: 'book' },
        { href: '/reports', label: 'แจ้งปัญหาข้อสอบ', icon: 'flag' },
      ],
    },
    ...(isAdmin ? [{ group: 'ผู้เรียนและการเงิน', items: [{ href: '/learners', label: 'ผู้เรียน', icon: 'users' as const }, { href: '/payments', label: 'ตรวจสลิป', icon: 'receipt' as const }] }] : []),
    {
      group: 'ระบบ',
      items: [
        { href: '/settings', label: 'ตั้งค่าธุรกิจ', icon: 'sliders' },
        ...(isAdmin
          ? [
              { href: '/users', label: 'ทีมงาน', icon: 'users' as const },
              { href: '/export', label: 'ส่งออก', icon: 'download' as const },
            ]
          : []),
      ],
    },
  ]
  return (
    <ShellFrame groups={groups} me={{ name: user.name ?? '', email: user.email, role }}>
      {children}
    </ShellFrame>
  )
}
