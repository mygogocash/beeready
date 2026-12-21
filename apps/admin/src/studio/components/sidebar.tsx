'use client'
import Link from 'next/link.js'
import { usePathname } from 'next/navigation.js'

import { cx } from '@/studio/ui/cx'
import { Icon, type IconName } from '@/studio/ui/icons'
import { Brand } from './brand'

export type NavLink = { href: string; label: string; icon: IconName; badge?: number; strong?: boolean }
export type NavGroup = { group: string; items: NavLink[] }

const isActive = (pathname: string, href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/'))

/** BR admin menu: Thai groups, the selected item in cocoa tint, counts as small pills. */
export function Sidebar({ groups, footer, onNavigate }: { groups: NavGroup[]; footer?: React.ReactNode; onNavigate?: () => void }) {
  const pathname = usePathname() ?? '/'
  return (
    <nav className="flex h-full flex-col gap-[18px] px-3 py-5" aria-label="เมนูหลัก">
      <div className="px-2">
        <Brand />
      </div>
      {groups.map((g) => (
        <div key={g.group || 'top'} className="flex flex-col gap-0.5">
          {g.group && <p className="px-2 pb-1.5 text-[12px] leading-4 text-fu-muted">{g.group}</p>}
          {g.items.map((it) => {
            const on = isActive(pathname, it.href)
            return (
              <Link
                key={it.href}
                href={it.href}
                onClick={onNavigate}
                aria-current={on ? 'page' : undefined}
                className={cx(
                  'br-press flex items-center gap-2.5 rounded-fu-md px-2 py-[7px] text-[14px] focus-visible:outline-2 focus-visible:outline-fu-series-2',
                  on ? 'bg-fu-accent-soft font-bold text-fu-accent' : 'text-fu-ink hover:bg-fu-hover',
                )}
              >
                <Icon name={it.icon} size={18} className={on ? 'text-fu-accent' : 'text-fu-muted'} />
                <span className="flex-1 text-left">{it.label}</span>
                {it.badge !== undefined && it.badge > 0 && (
                  <span
                    className={cx(
                      'rounded-full px-[7px] text-[12px] font-medium leading-[18px]',
                      it.strong ? 'bg-fu-accent text-white' : 'bg-fu-sunken text-fu-muted',
                    )}
                  >
                    {it.badge}
                  </span>
                )}
              </Link>
            )
          })}
        </div>
      ))}
      {footer && <div className="mt-auto border-t border-fu-line pt-2.5">{footer}</div>}
    </nav>
  )
}
