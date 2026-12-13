'use server'
import { revalidatePath } from 'next/cache.js'

import { act, as } from '@/studio/server'

/** Matched by id, file name AND upload time (never changes), so a stale page never changes another image's description. */
export async function updateAlt(id: number, filename: string, createdAt: string, alt: string) {
  const result = await act(async (staff) => {
    if (!alt.trim()) throw new Error('Describe the image for screen readers.')
    const res = await staff.payload.update({ collection: 'media', where: { and: [{ id: { equals: id } }, { filename: { equals: filename } }, { createdAt: { equals: createdAt } }] }, data: { alt: alt.trim() }, ...as(staff) })
    if (res.errors.length) throw new Error(String(res.errors[0].message))
    if (res.docs.length !== 1) throw new Error('This image has changed. Reload the page and try again.')
  }, 'admin', 'editor')
  revalidatePath('/media')
  return result
}

/** Deletes the image on screen: matched by id AND file name, so a stale page never deletes another. */
export async function deleteMedia(id: number, filename: string, createdAt: string) {
  const result = await act(async (staff) => {
    const res = await staff.payload.delete({ collection: 'media', where: { and: [{ id: { equals: id } }, { filename: { equals: filename } }, { createdAt: { equals: createdAt } }] }, ...as(staff) })
    if (res.errors.length) throw new Error(String(res.errors[0].message))
    if (res.docs.length !== 1) throw new Error('This image has changed. Reload the page and try again.')
  }, 'admin')
  revalidatePath('/media')
  return result
}
