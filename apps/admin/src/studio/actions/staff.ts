'use server'
import { revalidatePath } from 'next/cache.js'

import { ROLES, type Role } from '@/access'
import { sameAccount } from '@/studio/accounts'
import { act, as } from '@/studio/server'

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

export async function setStaffRole(id: number, email: string, createdAt: string, role: string) {
  const result = await act(async (staff) => {
    if (!isRole(role)) throw new Error('Unknown role.')
    if (id === staff.user.id) throw new Error('You cannot change your own role.')
    const res = await staff.payload.update({ collection: 'users', where: sameAccount(id, email, createdAt), data: { role }, ...as(staff) })
    if (res.errors.length) throw new Error(String(res.errors[0].message))
    if (res.docs.length !== 1) throw new Error(CHANGED)
  }, 'admin')
  revalidatePath('/users')
  return result
}

export async function removeStaff(id: number, email: string, createdAt: string) {
  const result = await act(async (staff) => {
    if (id === staff.user.id) throw new Error('You cannot remove your own account here.')
    const res = await staff.payload.delete({ collection: 'users', where: sameAccount(id, email, createdAt), ...as(staff) })
    if (res.errors.length) throw new Error(String(res.errors[0].message))
    if (res.docs.length !== 1) throw new Error(CHANGED)
  }, 'admin')
  revalidatePath('/users')
  return result
}

/**
 * Unlocks an account after too many failed sign-ins. Admin-only (Users access.unlock). Payload
 * unlocks by email, so the row's account is checked first: a stale row whose account was removed
 * (and whose address now belongs to someone else) is refused.
 */
export async function unlockStaff(id: number, email: string, createdAt: string) {
  const result = await act(async (staff) => {
    const user = await staff.payload.findByID({ collection: 'users', id, depth: 0, disableErrors: true, ...as(staff) })
    if (!user || user.email.toLowerCase() !== email.trim().toLowerCase() || user.createdAt !== createdAt) throw new Error(CHANGED)
    await staff.payload.unlock({ collection: 'users', data: { email: user.email } as never, ...as(staff) })
  }, 'admin')
  revalidatePath('/users')
  return result
}

/** Anyone: their own name, and their password when they give the current one. */
export async function updateMyAccount(input: { name: string; currentPassword: string; newPassword: string }) {
  return act(async (staff) => {
    const data: { name: string | null; password?: string } = { name: input.name.trim() || null }
    if (input.newPassword) {
      if (input.newPassword.length < 12) throw new Error('Use a new password of at least 12 characters.')
      let proved: { id?: unknown; createdAt?: unknown } | undefined
      try {
        proved = (await staff.payload.login({ collection: 'users', data: { email: staff.user.email, password: input.currentPassword } })).user
      } catch {
        throw new Error('Your current password is incorrect.')
      }
      // The password was proved for this very account, not a newer one that took its id or address.
      if (proved?.id !== staff.user.id || proved?.createdAt !== staff.user.createdAt) throw new Error('Your account has changed. Sign in again.')
      data.password = input.newPassword
    }
    // Matched by id AND the session's email, so the update only reaches the account that proved the password.
    const res = await staff.payload.update({ collection: 'users', where: sameAccount(staff.user.id, staff.user.email, staff.user.createdAt), data, ...as(staff) })
    if (res.errors.length) throw new Error(String(res.errors[0].message))
    if (res.docs.length !== 1) throw new Error('Your account has changed. Sign in again.')
  })
}
