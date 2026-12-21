import { redirect } from 'next/navigation.js'

import { currentStaff, getPayloadClient } from '@/studio/server'
import { Brand } from '@/studio/components/brand'
import { SignInForm } from './sign-in-form'

export const metadata = { title: 'เข้าสู่ระบบ' }
export const dynamic = 'force-dynamic'

export default async function SignInPage() {
  if (await currentStaff()) redirect('/')
  // Before any account exists, the form creates the first admin (Payload's first-register
  // endpoint refuses once a user exists, and the Users hook makes the first user an admin).
  const payload = await getPayloadClient()
  const firstRun = (await payload.count({ collection: 'users' })).totalDocs === 0
  return (
    <main className="br-page flex min-h-dvh items-center justify-center bg-fu-page p-4">
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex justify-center">
          <Brand />
        </div>
        <div className="rounded-fu-xl border border-fu-line bg-fu-surface p-7">
          <h1 className="text-[22px] font-bold text-fu-ink">{firstRun ? 'สร้างแอดมินคนแรก' : 'เข้าสู่ระบบแอดมิน'}</h1>
          <p className="mt-1 text-[14px] text-fu-muted">
            {firstRun ? 'ยังไม่มีบัญชีทีมงาน บัญชีนี้จะเป็นแอดมิน' : 'สำหรับทีมงาน BeeReady: แอดมิน ผู้เขียน และผู้ตรวจ'}
          </p>
          <SignInForm firstRun={firstRun} />
        </div>
      </div>
    </main>
  )
}
