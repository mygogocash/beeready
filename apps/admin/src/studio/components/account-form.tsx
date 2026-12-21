'use client'
import { ROLE_TH } from '@/studio/labels'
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
    if (newPassword && newPassword !== String(f.get('confirm') ?? '')) return setMsg({ tone: 'negative', text: 'รหัสผ่านใหม่ไม่ตรงกัน' })
    setMsg(null)
    start(async () => {
      let res: { ok: boolean; error?: string }
      try {
        res = await updateMyAccount({ name: String(f.get('name') ?? ''), currentPassword: String(f.get('currentPassword') ?? ''), newPassword })
      } catch {
        res = { ok: false, error: 'ส่งไม่ถึงระบบ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง' }
      }
      if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'ไม่สำเร็จ' })
      setMsg({ tone: 'positive', text: newPassword ? 'บันทึกแล้ว และเปลี่ยนรหัสผ่านแล้ว' : 'บันทึกแล้ว' })
      ;(form.elements.namedItem('currentPassword') as HTMLInputElement).value = ''
      ;(form.elements.namedItem('newPassword') as HTMLInputElement).value = ''
      ;(form.elements.namedItem('confirm') as HTMLInputElement).value = ''
      router.refresh()
    })
  }

  return (
    <form onSubmit={onSubmit} className="grid max-w-2xl gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Card title="ข้อมูลของฉัน">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="ชื่อ" name="name" defaultValue={name} autoComplete="name" />
          <Input label="อีเมล" value={email} disabled hint={`บทบาท: ${ROLE_TH[role] ?? role} แอดมินเท่านั้นที่เปลี่ยนบทบาทได้`} readOnly />
        </div>
      </Card>
      <Card title="เปลี่ยนรหัสผ่าน">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label="รหัสผ่านปัจจุบัน" name="currentPassword" type="password" autoComplete="current-password" />
          <Input label="รหัสผ่านใหม่" name="newPassword" type="password" minLength={12} autoComplete="new-password" hint="อย่างน้อย 12 ตัว" />
          <Input label="ยืนยันรหัสผ่านใหม่" name="confirm" type="password" autoComplete="new-password" />
        </div>
      </Card>
      <div>
        <Button type="submit" variant="accent" disabled={pending}>
          {pending ? 'กำลังบันทึก…' : 'บันทึก'}
        </Button>
      </div>
    </form>
  )
}
