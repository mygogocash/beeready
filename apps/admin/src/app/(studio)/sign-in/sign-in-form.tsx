'use client'
import { useRouter } from 'next/navigation.js'
import { type FormEvent, useState } from 'react'

import { Button } from '@/studio/ui/button'
import { Input } from '@/studio/ui/input'

/**
 * Signs in through Payload's own REST endpoint, which sets the httpOnly session cookie and applies
 * Payload's lockout after repeated failures. Nothing about the password passes through the studio.
 */
export function SignInForm({ firstRun }: { firstRun: boolean }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const body: Record<string, string> = { email: String(form.get('email') ?? ''), password: String(form.get('password') ?? '') }
    if (firstRun) {
      if (body.password.length < 12) return setError('Use a password of at least 12 characters.')
      if (body.password !== String(form.get('confirm') ?? '')) return setError('The two passwords do not match.')
      body.name = String(form.get('name') ?? '')
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(firstRun ? '/api/users/first-register' : '/api/users/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const json = (await res.json().catch((): null => null)) as { errors?: { message?: string }[] } | null
        setError(json?.errors?.[0]?.message ?? (res.status === 401 ? 'The email or password is incorrect.' : 'Sign-in failed. Please try again.'))
        return
      }
      router.replace('/')
      router.refresh()
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="mt-5 flex flex-col gap-4" onSubmit={onSubmit} noValidate={false}>
      {firstRun && <Input label="Name" name="name" autoComplete="name" />}
      <Input label="Email" name="email" type="email" autoComplete="username" required leadingIcon="mail" />
      <Input label="Password" name="password" type="password" autoComplete={firstRun ? 'new-password' : 'current-password'} required minLength={firstRun ? 12 : undefined} leadingIcon="lock" />
      {firstRun && <Input label="Confirm password" name="confirm" type="password" autoComplete="new-password" required minLength={12} leadingIcon="lock" />}
      {error && (
        <p role="alert" className="rounded-fu-sm bg-fu-negative-soft px-3 py-2 text-[13px] text-fu-negative-text">
          {error}
        </p>
      )}
      <Button type="submit" variant="accent" size="lg" disabled={busy}>
        {busy ? 'Please wait…' : firstRun ? 'Create admin account' : 'Sign in'}
      </Button>
    </form>
  )
}
