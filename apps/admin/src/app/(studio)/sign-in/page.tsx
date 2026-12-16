import { redirect } from 'next/navigation.js'

import { currentStaff, getPayloadClient } from '@/studio/server'
import { Brand } from '@/studio/components/brand'
import { SignInForm } from './sign-in-form'

export const metadata = { title: 'Sign in' }
export const dynamic = 'force-dynamic'

export default async function SignInPage() {
  if (await currentStaff()) redirect('/')
  // Before any account exists, the form creates the first admin (Payload's first-register
  // endpoint refuses once a user exists, and the Users hook makes the first user an admin).
  const payload = await getPayloadClient()
  const firstRun = (await payload.count({ collection: 'users' })).totalDocs === 0
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex justify-center">
          <Brand />
        </div>
        <div className="rounded-fu-xl border border-fu-line bg-fu-surface p-6 shadow-fu-card">
          <h1 className="text-xl font-medium tracking-[-0.02em] text-fu-ink">{firstRun ? 'Create the first admin' : 'Sign in'}</h1>
          <p className="mt-1 text-[13px] text-fu-muted">
            {firstRun ? 'No staff account exists yet. This account will be an admin.' : 'For BeeReady staff: admins, editors and reviewers.'}
          </p>
          <SignInForm firstRun={firstRun} />
        </div>
      </div>
    </main>
  )
}
