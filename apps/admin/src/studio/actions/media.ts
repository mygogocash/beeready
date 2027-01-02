'use server'
import { revalidatePath } from 'next/cache.js'
import { APIError } from 'payload'

import { withRecordLock } from '@/lib/record-lock'
import { act, as, type Staff } from '@/studio/server'

const CHANGED = 'This image has changed. Reload the page and try again.'
const isPositiveInt = (id: unknown): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0
const userError = (msg: string) => new APIError(msg, 400, null, true)

/**
 * Runs `write` with the image's lock held, after checking under the lock that the id still holds
 * the image on screen (file name AND upload time, which never change). Every other change or delete
 * of the image waits for the lock (Media hooks), so the write by id, and a delete's file cleanup,
 * reach exactly that image.
 */
function onImage(staff: Staff, id: number, filename: string, createdAt: string, write: Parameters<typeof withRecordLock>[4]) {
  if (!isPositiveInt(id)) throw userError('รหัสรูปไม่ถูกต้อง')
  return withRecordLock(
    staff.payload,
    'media',
    id,
    async () => {
      const doc = await staff.payload.findByID({ collection: 'media', id, depth: 0, disableErrors: true, ...as(staff) })
      if (!doc || doc.filename !== filename || doc.createdAt !== createdAt) throw userError(CHANGED)
      return doc
    },
    write,
  )
}

export async function updateAlt(id: number, filename: string, createdAt: string, alt: string) {
  const result = await act(async (staff) => {
    if (!alt.trim()) throw userError('เขียนคำอธิบายรูปให้โปรแกรมอ่านหน้าจอ')
    await onImage(staff, id, filename, createdAt, async (context) => {
      await staff.payload.update({ collection: 'media', id, data: { alt: alt.trim() }, context, ...as(staff) })
    })
  }, 'admin', 'editor')
  if (result.ok) revalidatePath('/media')
  return result
}

/** Deletes the image on screen, never one that has since taken its id. */
export async function deleteMedia(id: number, filename: string, createdAt: string) {
  const result = await act(async (staff) => {
    await onImage(staff, id, filename, createdAt, async (context) => {
      await staff.payload.delete({ collection: 'media', id, context, ...as(staff) })
    })
  }, 'admin')
  if (result.ok) revalidatePath('/media')
  return result
}
