'use server'
import { revalidatePath } from 'next/cache.js'

import { pushSetting } from '@/lib/settings-push'
import { act, as } from '@/studio/server'

const CHANGED = 'This was changed by someone else after you opened it. Reload the page to see the latest version.'

type Status = 'draft' | 'published'
const isStatus = (s: string): s is Status => s === 'draft' || s === 'published'

export type LessonInput = { id: number | null; version: string | null; lessonId: string; status: string; doc: unknown }

/** Creates or updates a lesson. The collection checks who may publish and the lesson rules. */
export async function saveLesson(input: LessonInput) {
  const result = await act(async (staff) => {
    if (!isStatus(input.status)) throw new Error('Unknown status.')
    if (input.id == null) {
      const created = await staff.payload.create({ collection: 'lessons', data: { lessonId: input.lessonId.trim(), status: input.status, doc: input.doc as never }, ...as(staff) })
      return { id: created.id, version: created.updatedAt }
    }
    const stored = await staff.payload.findByID({ collection: 'lessons', id: input.id, depth: 0, disableErrors: true, ...as(staff) })
    if (!stored) throw new Error('This lesson no longer exists.')
    if (stored.updatedAt !== input.version) throw new Error(CHANGED)
    // The lesson id never changes: it is how the app finds the lesson.
    const updated = await staff.payload.update({ collection: 'lessons', id: input.id, data: { status: input.status, doc: input.doc as never }, ...as(staff) })
    return { id: updated.id, version: updated.updatedAt }
  }, 'admin', 'editor', 'reviewer')
  revalidatePath('/lessons')
  return result
}

export async function deleteLesson(id: number, version: string) {
  const result = await act(async (staff) => {
    const stored = await staff.payload.findByID({ collection: 'lessons', id, depth: 0, disableErrors: true, ...as(staff) })
    if (!stored || stored.updatedAt !== version) throw new Error(CHANGED)
    await staff.payload.delete({ collection: 'lessons', id, ...as(staff) })
  }, 'admin')
  revalidatePath('/lessons')
  return result
}

export type SetInput = { id: number | null; version: string | null; setId: string; title: string; status: string; questionIds: string[] }

export async function saveSet(input: SetInput) {
  const result = await act(async (staff) => {
    if (!isStatus(input.status)) throw new Error('Unknown status.')
    const data = { title: input.title.trim(), status: input.status, questionIds: input.questionIds }
    if (input.id == null) {
      const created = await staff.payload.create({ collection: 'practice-sets', data: { ...data, setId: input.setId.trim() }, ...as(staff) })
      return { id: created.id, version: created.updatedAt }
    }
    const stored = await staff.payload.findByID({ collection: 'practice-sets', id: input.id, depth: 0, disableErrors: true, ...as(staff) })
    if (!stored) throw new Error('This set no longer exists.')
    if (stored.updatedAt !== input.version) throw new Error(CHANGED)
    const updated = await staff.payload.update({ collection: 'practice-sets', id: input.id, data, ...as(staff) })
    return { id: updated.id, version: updated.updatedAt }
  }, 'admin', 'editor', 'reviewer')
  revalidatePath('/sets')
  return result
}

export async function deleteSet(id: number, version: string) {
  const result = await act(async (staff) => {
    const stored = await staff.payload.findByID({ collection: 'practice-sets', id, depth: 0, disableErrors: true, ...as(staff) })
    if (!stored || stored.updatedAt !== version) throw new Error(CHANGED)
    await staff.payload.delete({ collection: 'practice-sets', id, ...as(staff) })
  }, 'admin')
  revalidatePath('/sets')
  return result
}

/** Saves one exam setting (admins only; the collection checks the list). */
export async function saveSetting(key: string, version: string | null, value: unknown) {
  const result = await act(async (staff) => {
    if (key !== 'official-dates' && key !== 'full-sets' && key !== 'pricing' && key !== 'promo' && key !== 'sessions') throw new Error('Unknown setting.')
    const found = await staff.payload.find({ collection: 'kru-settings', where: { key: { equals: key } }, limit: 1, depth: 0, ...as(staff) })
    const stored = found.docs[0]
    if (!stored) {
      const created = await staff.payload.create({ collection: 'kru-settings', data: { key, value: value as never }, ...as(staff) })
      return { version: created.updatedAt }
    }
    if (stored.updatedAt !== version) throw new Error(CHANGED)
    const updated = await staff.payload.update({ collection: 'kru-settings', id: stored.id, data: { value: value as never }, ...as(staff) })
    return { version: updated.updatedAt }
  }, 'admin')
  revalidatePath('/settings')
  // A saved setting goes on to the app, which serves it to learners. The save stands either way.
  const pushed = result.ok ? await pushSetting(process.env as Record<string, string | undefined>, key, value) : null
  return { ...result, pushed }
}
