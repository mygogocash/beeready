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
  { value: 'admin', label: 'แอดมิน' },
  { value: 'editor', label: 'ผู้เขียน' },
  { value: 'reviewer', label: 'ผู้ตรวจ' },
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
        res = { ok: false, error: 'ส่งไม่ถึงระบบ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง' }
      }
      if (!res.ok) {
        failed?.()
        return setMsg({ tone: 'negative', text: res.error ?? 'ไม่สำเร็จ' })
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
      'เพิ่มทีมงานแล้ว ให้รหัสผ่านกับเขาโดยตรงหรือทางช่องส่วนตัว',
      () => form.reset(),
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Table head={['ชื่อ', 'อีเมล', 'บทบาท', 'เพิ่มเมื่อ', '']}>
        {rows.map((r) => (
          <tr key={`${r.id}:${r.createdAt}`} className="border-t border-fu-line">
            <td className="py-3 pl-4 font-medium text-fu-ink">
              {r.name || '—'} {r.id === meId && <Badge className="ml-1">คุณ</Badge>} {r.locked && <Badge tone="negative" className="ml-1">ถูกล็อก</Badge>}
            </td>
            <td className="py-3 text-fu-body">{r.email}</td>
            <td className="py-3">
              <NativeSelect
                aria-label={`บทบาทของ ${r.email}`}
                value={picked[r.id] ?? r.role}
                disabled={pending || r.id === meId}
                onChange={(e) => {
                  const role = e.target.value
                  setPicked((prev) => ({ ...prev, [r.id]: role }))
                  run(() => setStaffRole(r.id, r.email, r.createdAt, role), `เปลี่ยนบทบาทของ ${r.email} แล้ว`, () => forget(r.id), () => forget(r.id))
                }}
                options={ROLE_OPTIONS}
              />
            </td>
            <td className="py-3 text-fu-muted">{r.created}</td>
            <td className="py-3 pr-4 text-right">
              <div className="flex justify-end gap-1">
                {r.locked && (
                  <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => unlockStaff(r.id, r.email, r.createdAt), `ปลดล็อก ${r.email} แล้ว`)}>
                    ปลดล็อก
                  </Button>
                )}
                {r.id !== meId && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-fu-negative-text"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm(`ลบ ${r.email} ออกจากทีม? เขาจะเข้าระบบไม่ได้อีก`)) run(() => removeStaff(r.id, r.email, r.createdAt), `ลบ ${r.email} แล้ว`)
                    }}
                  >
                    ลบออก
                  </Button>
                )}
              </div>
            </td>
          </tr>
        ))}
      </Table>
      <Card title="เพิ่มทีมงาน">
        <form onSubmit={onAdd} className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-[1fr_1fr_160px_1fr_auto] xl:items-end">
          <Input label="อีเมล" name="email" type="email" required autoComplete="off" />
          <Input label="ชื่อ" name="name" autoComplete="off" />
          <NativeSelect label="บทบาท" name="role" defaultValue="editor" options={ROLE_OPTIONS} />
          <Input label="รหัสผ่านแรก" name="password" type="password" required minLength={12} autoComplete="new-password" hint="อย่างน้อย 12 ตัว" />
          <Button type="submit" variant="accent" disabled={pending}>
            เพิ่ม
          </Button>
        </form>
      </Card>
    </div>
  )
}
