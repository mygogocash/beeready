'use client'
import { useRouter } from 'next/navigation.js'
import { type ReactNode, useEffect, useRef, useState } from 'react'

import { DropdownMenu } from '@/studio/ui/dropdown-menu'
import { Icon } from '@/studio/ui/icons'
import { IconButton } from '@/studio/ui/icon-button'
import { Brand } from './brand'
import { Notice } from './page'
import { type NavGroup, Sidebar } from './sidebar'

type Me = { name: string; email: string; role: string }

/** App frame: fixed sidebar on wide screens, a drawer on narrow ones, and the account menu. */
export function ShellFrame({ groups, me, children }: { groups: NavGroup[]; me: Me; children: ReactNode }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [dark, setDark] = useState(false)
  const [signOutError, setSignOutError] = useState(false)
  const drawer = useRef<HTMLDivElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const page = useRef<HTMLDivElement>(null)
  useEffect(() => setDark(document.documentElement.classList.contains('dark')), [])
  // The drawer only exists below the lg breakpoint: widening the window closes it (and its cleanup
  // makes the page interactive again).
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 1024px)')
    const onChange = () => wide.matches && setOpen(false)
    onChange()
    wide.addEventListener('change', onChange)
    return () => wide.removeEventListener('change', onChange)
  }, [])

  // The narrow-screen drawer is a modal: focus moves into it, Tab stays inside, the page behind is
  // inert, and Escape or closing puts focus back on the menu button.
  useEffect(() => {
    if (!open) return
    const root = drawer.current
    const behind = page.current
    const button = menuButton.current
    behind?.setAttribute('inert', '')
    const focusable = () => Array.from(root?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? []).filter((el) => el.tabIndex >= 0)
    focusable()[0]?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return setOpen(false)
      if (e.key !== 'Tab') return
      const items = focusable()
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      behind?.removeAttribute('inert')
      button?.focus()
    }
  }, [open])

  function toggleTheme() {
    const next = !dark
    setDark(next)
    document.documentElement.classList.toggle('dark', next)
    try {
      localStorage.setItem('studio-theme', next ? 'dark' : 'light')
    } catch {}
  }

  /** Leaves only once Payload confirms the session ended; otherwise says so and stays. */
  async function signOut() {
    setSignOutError(false)
    const res = await fetch('/api/users/logout', { method: 'POST', credentials: 'same-origin' }).catch((): null => null)
    if (!res?.ok) return setSignOutError(true)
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
        <div ref={drawer} role="dialog" aria-modal="true" aria-label="Menu" className="fixed inset-0 z-40 lg:hidden">
          <button aria-label="Close menu" tabIndex={-1} className="absolute inset-0 bg-fu-scrim" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 border-r border-fu-line bg-fu-page shadow-fu-overlay">
            <Sidebar groups={groups} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
      <div ref={page}>
      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-fu-line bg-fu-page/90 px-4 backdrop-blur sm:px-6">
        <IconButton ref={menuButton} icon="menu" label="Open menu" size="sm" className="lg:hidden" aria-expanded={open} onClick={() => setOpen(true)} />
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
      <main className="mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6 sm:py-8">
        {signOutError && (
          <div className="mb-4">
            <Notice tone="negative">Sign-out did not go through, so you are still signed in. Check your connection and choose Sign out again.</Notice>
          </div>
        )}
        {children}
      </main>
      </div>
    </div>
  )
}
