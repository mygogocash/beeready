'use server'
import { revalidatePath } from 'next/cache.js'

import { ROLES, type Role } from '@/access'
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

export async function setStaffRole(id: number, role: string) {
  const result = await act(async (staff) => {
    if (!isRole(role)) throw new Error('Unknown role.')
    await staff.payload.update({ collection: 'users', id, data: { role }, ...as(staff) })
  }, 'admin')
  revalidatePath('/users')
  return result
}

export async function removeStaff(id: number) {
  const result = await act(async (staff) => {
    if (id === staff.user.id) throw new Error('You cannot remove your own account here.')
    await staff.payload.delete({ collection: 'users', id, ...as(staff) })
  }, 'admin')
  revalidatePath('/users')
  return result
}

/** Unlocks an account after too many failed sign-ins. Admin-only (Users access.unlock). */
export async function unlockStaff(email: string) {
  const result = await act(async (staff) => {
    await staff.payload.unlock({ collection: 'users', data: { email } as never, ...as(staff) })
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
      try {
        await staff.payload.login({ collection: 'users', data: { email: staff.user.email, password: input.currentPassword } })
      } catch {
        throw new Error('Your current password is incorrect.')
      }
      data.password = input.newPassword
    }
    await staff.payload.update({ collection: 'users', id: staff.user.id, data, ...as(staff) })
  })
}
