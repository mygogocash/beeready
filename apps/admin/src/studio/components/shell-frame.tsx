'use client'
import { useRouter } from 'next/navigation.js'
import { type ReactNode, useEffect, useState } from 'react'

import { DropdownMenu } from '@/studio/ui/dropdown-menu'
import { Icon } from '@/studio/ui/icons'
import { IconButton } from '@/studio/ui/icon-button'
import { Brand } from './brand'
import { type NavGroup, Sidebar } from './sidebar'

type Me = { name: string; email: string; role: string }

/** App frame: fixed sidebar on wide screens, a drawer on narrow ones, and the account menu. */
export function ShellFrame({ groups, me, children }: { groups: NavGroup[]; me: Me; children: ReactNode }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [dark, setDark] = useState(false)
  useEffect(() => setDark(document.documentElement.classList.contains('dark')), [])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  function toggleTheme() {
    const next = !dark
    setDark(next)
    document.documentElement.classList.toggle('dark', next)
    try {
      localStorage.setItem('studio-theme', next ? 'dark' : 'light')
    } catch {}
  }

  async function signOut() {
    await fetch('/api/users/logout', { method: 'POST', credentials: 'same-origin' }).catch((): null => null)
    router.replace('/sign-in')
    router.refresh()
  }

  const initials = (me.name || me.email).trim().slice(0, 1).toUpperCase()

  return (
    <div className="min-h-dvh lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-fu-line bg-fu-page lg:block">
        <Sidebar groups={groups} />
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button aria-label="Close menu" className="absolute inset-0 bg-fu-scrim" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 border-r border-fu-line bg-fu-page shadow-fu-overlay">
            <Sidebar groups={groups} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-fu-line bg-fu-page/90 px-4 backdrop-blur sm:px-6">
        <IconButton icon="menu" label="Open menu" size="sm" className="lg:hidden" onClick={() => setOpen(true)} />
        <div className="lg:hidden">
          <Brand />
        </div>
        <div className="flex-1" />
        <IconButton icon={dark ? 'sun' : 'moon'} label={dark ? 'Switch to light mode' : 'Switch to dark mode'} size="sm" onClick={toggleTheme} />
        <DropdownMenu
          trigger={
            <button className="flex items-center gap-2 rounded-full border border-fu-line-strong bg-fu-surface py-1 pl-1 pr-2.5 text-[13px] font-medium text-fu-ink hover:bg-fu-hover focus-visible:outline-2 focus-visible:outline-fu-accent">
              <span className="flex size-7 items-center justify-center rounded-full text-xs text-white [background:var(--fu-accent-grad)]">{initials}</span>
              <span className="hidden max-w-40 truncate sm:inline">{me.name || me.email}</span>
              <span className="hidden rounded-full bg-fu-hover px-2 text-[11px] text-fu-muted sm:inline">{me.role}</span>
              <Icon name="chevron-down" size={14} className="text-fu-muted" />
            </button>
          }
          items={[
            { label: 'My account', icon: 'user', onSelect: () => router.push('/account') },
            'separator',
            { label: 'Sign out', icon: 'log-out', danger: true, onSelect: signOut },
          ]}
        />
      </header>
      <main className="mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  )
}
