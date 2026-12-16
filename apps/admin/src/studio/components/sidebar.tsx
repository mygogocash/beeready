'use client'
import Link from 'next/link.js'
import { usePathname } from 'next/navigation.js'

import { cx } from '@/studio/ui/cx'
import { Icon, type IconName } from '@/studio/ui/icons'
import { Brand } from './brand'

export type NavLink = { href: string; label: string; icon: IconName; badge?: number }
export type NavGroup = { group: string; items: NavLink[] }

const isActive = (pathname: string, href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/'))

/** Loopo's sidebar navigation, as links: grouped items, active surface with hairline, count badges. */
export function Sidebar({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) {
  const pathname = usePathname() ?? '/'
  return (
    <nav className="flex h-full flex-col gap-5 p-3" aria-label="Main">
      <div className="px-2 pt-1">
        <Brand />
      </div>
      {groups.map((g) => (
        <div key={g.group} className="flex flex-col gap-0.5">
          <p className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-[0.05em] text-fu-faint">{g.group}</p>
          {g.items.map((it) => {
            const on = isActive(pathname, it.href)
            return (
              <Link
                key={it.href}
                href={it.href}
                onClick={onNavigate}
                aria-current={on ? 'page' : undefined}
                className={cx(
                  'flex h-9 items-center gap-2.5 rounded-fu-md border px-2.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-fu-accent',
                  on ? 'border-fu-line-strong bg-fu-selected text-fu-ink' : 'border-transparent text-fu-muted hover:bg-fu-hover hover:text-fu-body',
                )}
              >
                <Icon name={it.icon} size={17} />
                <span className="flex-1 text-left">{it.label}</span>
                {it.badge !== undefined && it.badge > 0 && (
                  <span className="rounded-full bg-fu-surface px-1.5 text-[11px] tabular-nums text-fu-muted ring-1 ring-fu-line">{it.badge}</span>
                )}
              </Link>
            )
          })}
        </div>
      ))}
    </nav>
  )
}
