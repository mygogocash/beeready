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

export async function deleteMedia(id: number) {
  const result = await act(async (staff) => {
    await staff.payload.delete({ collection: 'media', id, ...as(staff) })
  }, 'admin')
  revalidatePath('/media')
  return result
}
