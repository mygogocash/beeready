'use server'
import { revalidatePath } from 'next/cache.js'

import { ROLES, type Role } from '@/access'
import type { RequestContext } from 'payload'

import { lockAccount, unlockAccount } from '@/lib/account-lock'
import { act, as, type Staff } from '@/studio/server'

const isRole = (r: string): r is Role => (ROLES as readonly string[]).includes(r)

/** Admins only (the Users collection refuses everyone else anyway). */
export async function addStaff(input: { email: string; name: string; role: string; password: string }) {
  const result = await act(async (staff) => {
    if (!isRole(input.role)) throw new Error('Choose a role.')
    if (input.password.length < 12) throw new Error('Use a password of at least 12 characters.')
    await staff.payload.create({ collection: 'users', data: { email: input.email.trim(), name: input.name.trim() || null, role: input.role, password: input.password }, ...as(staff) })
  }, 'admin')
  revalidatePath('/users')
  return result
}

const CHANGED = 'This account has changed. Reload the page and try again.'

/**
 * Runs `write` on the account (id, email, creation time) with the account's lock held: the account
 * is checked under the lock, and every other change or delete of it (studio, /admin or REST) waits
 * for the lock (Users hooks), so the write by id reaches exactly the account that was checked.
 * `write` gets the context to pass to Payload, which carries the lock's token.
 */
async function onAccount(staff: Staff, id: number, email: string, createdAt: string, changed: string, write: (context: RequestContext, account: { email: string }) => Promise<void>) {
  const context: RequestContext = {}
  await lockAccount(staff.payload, context, id)
  try {
    const user = await staff.payload.findByID({ collection: 'users', id, depth: 0, disableErrors: true, ...as(staff) })
    if (!user || user.email.toLowerCase() !== email.trim().toLowerCase() || user.createdAt !== createdAt) throw new Error(changed)
    await write(context, { email: user.email })
  } finally {
    await unlockAccount(staff.payload, context, id)
  }
}

export async function setStaffRole(id: number, email: string, createdAt: string, role: string) {
  const result = await act(async (staff) => {
    if (!isRole(role)) throw new Error('Unknown role.')
    if (id === staff.user.id) throw new Error('You cannot change your own role.')
    await onAccount(staff, id, email, createdAt, CHANGED, async (context) => {
      await staff.payload.update({ collection: 'users', id, data: { role }, context, ...as(staff) })
    })
  }, 'admin')
  revalidatePath('/users')
  return result
}

export async function removeStaff(id: number, email: string, createdAt: string) {
  const result = await act(async (staff) => {
    if (id === staff.user.id) throw new Error('You cannot remove your own account here.')
    await onAccount(staff, id, email, createdAt, CHANGED, async (context) => {
      await staff.payload.delete({ collection: 'users', id, context, ...as(staff) })
    })
  }, 'admin')
  revalidatePath('/users')
  return result
}

/**
 * Unlocks an account after too many failed sign-ins. Admin-only (Users access.unlock). Payload
 * unlocks by email, so it runs with the account's lock held after the account is checked: no other
 * account can take that email until the unlock is done.
 */
export async function unlockStaff(id: number, email: string, createdAt: string) {
  const result = await act(async (staff) => {
    await onAccount(staff, id, email, createdAt, CHANGED, async (_context, account) => {
      await staff.payload.unlock({ collection: 'users', data: { email: account.email } as never, ...as(staff) })
    })
  }, 'admin')
  revalidatePath('/users')
  return result
}

/** Anyone: their own name, and their password when they give the current one. */
export async function updateMyAccount(input: { name: string; currentPassword: string; newPassword: string }) {
  return act(async (staff) => {
    const me = { id: staff.user.id, email: staff.user.email, createdAt: staff.user.createdAt }
    const gone = 'Your account has changed. Sign in again.'
    const data: { name: string | null; password?: string } = { name: input.name.trim() || null }
    // The whole change, the password check included, runs with this account's lock held, so the
    // account that proved the password is the one written (by id) and nothing replaces it meanwhile.
    await onAccount(staff, me.id, me.email, me.createdAt, gone, async (context) => {
      if (input.newPassword) {
        if (input.newPassword.length < 12) throw new Error('Use a new password of at least 12 characters.')
        let proved: { id?: unknown; createdAt?: unknown } | undefined
        try {
          proved = (await staff.payload.login({ collection: 'users', data: { email: me.email, password: input.currentPassword } })).user
        } catch {
          throw new Error('Your current password is incorrect.')
        }
        if (proved?.id !== me.id || proved?.createdAt !== me.createdAt) throw new Error(gone)
        data.password = input.newPassword
      }
      await staff.payload.update({ collection: 'users', id: me.id, data, context, ...as(staff) })
    })
  })
}
