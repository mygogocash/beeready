'use client'
import { useRouter } from 'next/navigation.js'
import { type FormEvent, useState, useTransition } from 'react'

import { updateMyAccount } from '@/studio/actions/staff'
import { Card, Notice } from '@/studio/components/page'
import { Button } from '@/studio/ui/button'
import { Input } from '@/studio/ui/input'

export function AccountForm({ name, email, role }: { name: string; email: string; role: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ tone: 'negative' | 'positive'; text: string } | null>(null)

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    const newPassword = String(f.get('newPassword') ?? '')
    if (newPassword && newPassword !== String(f.get('confirm') ?? '')) return setMsg({ tone: 'negative', text: 'The new passwords do not match.' })
    setMsg(null)
    start(async () => {
      let res: { ok: boolean; error?: string }
      try {
        res = await updateMyAccount({ name: String(f.get('name') ?? ''), currentPassword: String(f.get('currentPassword') ?? ''), newPassword })
      } catch {
        res = { ok: false, error: 'The request did not reach the server. Check your connection and try again.' }
      }
      if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'Failed.' })
      setMsg({ tone: 'positive', text: newPassword ? 'Saved, and your password is changed.' : 'Saved.' })
      ;(form.elements.namedItem('currentPassword') as HTMLInputElement).value = ''
      ;(form.elements.namedItem('newPassword') as HTMLInputElement).value = ''
      ;(form.elements.namedItem('confirm') as HTMLInputElement).value = ''
      router.refresh()
    })
  }

  return (
    <form onSubmit={onSubmit} className="grid max-w-2xl gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Card title="Profile">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Name" name="name" defaultValue={name} autoComplete="name" />
          <Input label="Email" value={email} disabled hint={`Role: ${role}. Only an admin changes roles.`} readOnly />
        </div>
      </Card>
      <Card title="Change password">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label="Current password" name="currentPassword" type="password" autoComplete="current-password" />
          <Input label="New password" name="newPassword" type="password" minLength={12} autoComplete="new-password" hint="12 characters or more" />
          <Input label="Repeat new password" name="confirm" type="password" autoComplete="new-password" />
        </div>
      </Card>
      <div>
        <Button type="submit" variant="accent" disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  )
}
