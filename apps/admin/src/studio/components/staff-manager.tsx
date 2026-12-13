'use client'
import { useRouter } from 'next/navigation.js'
import { type FormEvent, useState, useTransition } from 'react'

import { addStaff, removeStaff, setStaffRole, unlockStaff } from '@/studio/actions/staff'
import { NativeSelect } from '@/studio/components/fields'
import { Card, Notice, Table } from '@/studio/components/page'
import { Badge } from '@/studio/ui/badge'
import { Button } from '@/studio/ui/button'
import { Input } from '@/studio/ui/input'

type Row = { id: number; email: string; name: string; role: string; locked: boolean; created: string; createdAt: string }
const ROLE_OPTIONS = [
  { value: 'admin', label: 'Admin' },
  { value: 'editor', label: 'Editor' },
  { value: 'reviewer', label: 'Reviewer' },
]

export function StaffManager({ rows, meId }: { rows: Row[]; meId: number }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ tone: 'negative' | 'positive'; text: string } | null>(null)
  // A role picked in the table, shown until the saved role comes back; dropped when the change fails.
  const [picked, setPicked] = useState<Record<number, string>>({})

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string, after?: () => void, failed?: () => void) => {
    setMsg(null)
    start(async () => {
      let res: { ok: boolean; error?: string }
      try {
        res = await fn()
      } catch {
        res = { ok: false, error: 'The request did not reach the server. Check your connection and try again.' }
      }
      if (!res.ok) {
        failed?.()
        return setMsg({ tone: 'negative', text: res.error ?? 'Failed.' })
      }
      setMsg({ tone: 'positive', text: done })
      after?.()
      router.refresh()
    })
  }
  const forget = (id: number) =>
    setPicked((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    run(
      () => addStaff({ email: String(f.get('email')), name: String(f.get('name')), role: String(f.get('role')), password: String(f.get('password')) }),
      'Staff member added. Give them their password in person or by a private channel.',
      () => form.reset(),
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Table head={['Name', 'Email', 'Role', 'Added', '']}>
        {rows.map((r) => (
          <tr key={`${r.id}:${r.createdAt}`} className="border-t border-fu-line">
            <td className="py-3 pl-4 font-medium text-fu-ink">
              {r.name || '—'} {r.id === meId && <Badge className="ml-1">You</Badge>} {r.locked && <Badge tone="negative" className="ml-1">Locked</Badge>}
            </td>
            <td className="py-3 text-fu-body">{r.email}</td>
            <td className="py-3">
              <NativeSelect
                aria-label={`Role of ${r.email}`}
                value={picked[r.id] ?? r.role}
                disabled={pending || r.id === meId}
                onChange={(e) => {
                  const role = e.target.value
                  setPicked((prev) => ({ ...prev, [r.id]: role }))
                  run(() => setStaffRole(r.id, r.email, r.createdAt, role), `Role of ${r.email} changed.`, () => forget(r.id), () => forget(r.id))
                }}
                options={ROLE_OPTIONS}
              />
            </td>
            <td className="py-3 text-fu-muted">{r.created}</td>
            <td className="py-3 pr-4 text-right">
              <div className="flex justify-end gap-1">
                {r.locked && (
                  <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => unlockStaff(r.id, r.email, r.createdAt), `${r.email} unlocked.`)}>
                    Unlock
                  </Button>
                )}
                {r.id !== meId && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-fu-negative-text"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm(`Remove ${r.email}? They will no longer be able to sign in.`)) run(() => removeStaff(r.id, r.email, r.createdAt), `${r.email} removed.`)
                    }}
                  >
                    Remove
                  </Button>
                )}
              </div>
            </td>
          </tr>
        ))}
      </Table>
      <Card title="Add a staff member">
        <form onSubmit={onAdd} className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-[1fr_1fr_160px_1fr_auto] xl:items-end">
          <Input label="Email" name="email" type="email" required autoComplete="off" />
          <Input label="Name" name="name" autoComplete="off" />
          <NativeSelect label="Role" name="role" defaultValue="editor" options={ROLE_OPTIONS} />
          <Input label="First password" name="password" type="password" required minLength={12} autoComplete="new-password" hint="12 characters or more" />
          <Button type="submit" variant="accent" disabled={pending}>
            Add
          </Button>
        </form>
      </Card>
    </div>
  )
}
