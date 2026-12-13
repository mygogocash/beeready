'use server'
import { revalidatePath } from 'next/cache.js'

import { act, as } from '@/studio/server'

export async function updateAlt(id: number, alt: string) {
  const result = await act(async (staff) => {
    if (!alt.trim()) throw new Error('Describe the image for screen readers.')
    await staff.payload.update({ collection: 'media', id, data: { alt: alt.trim() }, ...as(staff) })
  }, 'admin', 'editor')
  revalidatePath('/media')
  return result
}

/** Deletes the image on screen: matched by id AND file name, so a stale page never deletes another. */
export async function deleteMedia(id: number, filename: string) {
  const result = await act(async (staff) => {
    const res = await staff.payload.delete({ collection: 'media', where: { and: [{ id: { equals: id } }, { filename: { equals: filename } }] }, ...as(staff) })
    if (res.errors.length) throw new Error(String(res.errors[0].message))
    if (res.docs.length !== 1) throw new Error('This image has changed. Reload the page and try again.')
  }, 'admin')
  revalidatePath('/media')
  return result
}
