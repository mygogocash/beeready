'use client'
import { usePathname, useRouter } from 'next/navigation.js'
import { type ReactNode, useEffect, useRef, useState } from 'react'

import { DropdownMenu } from '@/studio/ui/dropdown-menu'
import { Icon } from '@/studio/ui/icons'
import { IconButton } from '@/studio/ui/icon-button'
import { Notice } from './page'
import { type NavGroup, Sidebar } from './sidebar'

type Me = { name: string; email: string; role: string }

/** App frame: fixed sidebar on wide screens, a drawer on narrow ones, and the account menu. */
export function ShellFrame({ groups, me, children }: { groups: NavGroup[]; me: Me; children: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [signOutError, setSignOutError] = useState(false)
  const drawer = useRef<HTMLDivElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const page = useRef<HTMLDivElement>(null)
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

  /** Leaves only once Payload confirms the session ended; otherwise says so and stays. */
  async function signOut() {
    setSignOutError(false)
    const res = await fetch('/api/users/logout', { method: 'POST', credentials: 'same-origin' }).catch((): null => null)
    if (!res?.ok) return setSignOutError(true)
    router.replace('/sign-in')
    router.refresh()
  }

  const initials = (me.name || me.email).trim().slice(0, 1).toUpperCase()
  const ROLE_TH: Record<string, string> = { admin: 'แอดมิน', editor: 'ผู้เขียน', reviewer: 'ผู้ตรวจ' }
  const account = (
    <DropdownMenu
      trigger={
        <button className="br-press flex w-full items-center gap-2.5 rounded-fu-md px-2 py-2 text-left hover:bg-fu-hover focus-visible:outline-2 focus-visible:outline-fu-series-2">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-fu-accent text-[13px] font-bold text-white">{initials}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] text-fu-ink">{me.name || me.email}</span>
            <span className="block truncate text-[12px] leading-4 text-fu-faint">{ROLE_TH[me.role] ?? me.role} · {me.email}</span>
          </span>
          <Icon name="chevron-down" size={14} className="text-fu-muted" />
        </button>
      }
      items={[
        { label: 'บัญชีของฉัน', icon: 'user', onSelect: () => router.push('/account') },
        'separator',
        { label: 'ออกจากระบบ', icon: 'log-out', danger: true, onSelect: signOut },
      ]}
    />
  )

  return (
    <div className="min-h-dvh lg:pl-[248px]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] bg-fu-page lg:block">
        <Sidebar groups={groups} footer={account} />
      </aside>
      {open && (
        <div ref={drawer} role="dialog" aria-modal="true" aria-label="เมนู" className="fixed inset-0 z-40 lg:hidden">
          <button aria-label="ปิดเมนู" tabIndex={-1} className="br-scrim absolute inset-0 bg-fu-scrim" onClick={() => setOpen(false)} />
          <aside className="br-panel absolute inset-y-0 left-0 w-72 bg-fu-page shadow-fu-overlay">
            <Sidebar groups={groups} footer={account} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
      <div ref={page} className="lg:py-2 lg:pr-2">
        <div className="relative min-h-[calc(100dvh-16px)] overflow-hidden border-fu-line bg-fu-surface lg:rounded-fu-xl lg:border">
          <header className="sticky top-0 z-20 flex h-[52px] items-center gap-3 border-b border-fu-line bg-fu-surface/95 px-4 backdrop-blur sm:px-6">
            <IconButton ref={menuButton} icon="menu" label="เปิดเมนู" size="sm" className="lg:hidden" aria-expanded={open} onClick={() => setOpen(true)} />
            <Crumbs />
          </header>
          <main key={pathname} className="br-page mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8">
            {signOutError && (
              <div className="mb-4">
                <Notice tone="negative">ยังออกจากระบบไม่ได้ ตรวจการเชื่อมต่อแล้วกดออกจากระบบอีกครั้ง</Notice>
              </div>
            )}
            {children}
          </main>
        </div>
      </div>
    </div>
  )
}

/** Where am I: menu group, page, and the record when one is open. */
const CRUMBS: [string, string[]][] = [
  ['/insights', ['อินไซต์']],
  ['/questions/sets', ['เนื้อหา', 'ข้อสอบ']],
  ['/questions', ['เนื้อหา', 'ข้อสอบ']],
  ['/review', ['เนื้อหา', 'ตรวจข้อสอบ']],
  ['/lessons', ['เนื้อหา', 'บทเรียน']],
  ['/reports', ['เนื้อหา', 'แจ้งปัญหาข้อสอบ']],
  ['/sets', ['เนื้อหา', 'ชุดข้อสอบ']],
  ['/catalog', ['เนื้อหา', 'โครงสร้างวิชา']],
  ['/media', ['เนื้อหา', 'รูปประกอบ']],
  ['/learners', ['ผู้เรียนและการเงิน', 'ผู้เรียน']],
  ['/payments', ['ผู้เรียนและการเงิน', 'ตรวจสลิป']],
  ['/ranking', ['ผู้เรียนและการเงิน', 'อันดับข้อสอบฟรี']],
  ['/settings', ['ระบบ', 'ตั้งค่าธุรกิจ']],
  ['/users', ['ระบบ', 'ทีมงาน']],
  ['/export', ['ระบบ', 'ส่งออก']],
  ['/account', ['บัญชีของฉัน']],
]
function Crumbs() {
  const pathname = usePathname() ?? '/'
  const hit = CRUMBS.find(([p]) => pathname === p || pathname.startsWith(p + '/'))
  const parts = hit ? [...hit[1]] : ['ภาพรวม']
  const rest = hit ? pathname.slice(hit[0].length).split('/').filter(Boolean) : []
  if (rest.length) {
    let seg = rest[0]
    try {
      seg = decodeURIComponent(seg)
    } catch {
      // Malformed percent-encoding in pathname: show the raw segment.
    }
    parts.push(rest[0] === 'new' ? 'เพิ่มใหม่' : rest[0] === 'import' ? 'นำเข้า' : seg)
  }
  return (
    <nav aria-label="ตำแหน่ง" className="flex min-w-0 items-center gap-1.5 text-[14px]">
      {parts.map((p, i) => (
        <span key={i} className="flex min-w-0 items-center gap-1.5">
          {i > 0 && <Icon name="chevron-right" size={14} className="text-fu-faint" />}
          <span className={i === parts.length - 1 ? 'truncate font-medium text-fu-ink' : 'truncate text-fu-faint'}>{p}</span>
        </span>
      ))}
    </nav>
  )
}
