'use server'
import { revalidatePath } from 'next/cache.js'
import type { RequestContext } from 'payload'

import { SETTING_KEYS, type SettingKey, settingLockId } from '@/lib/kru-settings'
import { lockRecord, unlockRecord, withRecordLock } from '@/lib/record-lock'
import { type PushResult, pushSetting } from '@/lib/settings-push'
import { act, as } from '@/studio/server'

const CHANGED = 'This was changed by someone else after you opened it. Reload the page to see the latest version.'

type Status = 'draft' | 'published'
const isStatus = (s: string): s is Status => s === 'draft' || s === 'published'
const isSettingKey = (k: string): k is SettingKey => (SETTING_KEYS as readonly string[]).includes(k)

export type LessonInput = { id: number | null; version: string | null; lessonId: string; status: string; doc: unknown }

/** Creates or updates a lesson. The collection checks who may publish and the lesson rules. */
export async function saveLesson(input: LessonInput) {
  const result = await act(async (staff) => {
    if (!isStatus(input.status)) throw new Error('Unknown status.')
    if (input.id == null) {
      const created = await staff.payload.create({ collection: 'lessons', data: { lessonId: input.lessonId.trim(), status: input.status, doc: input.doc as never }, ...as(staff) })
      return { id: created.id, version: created.updatedAt }
    }
    let out: { id: number; version: string } | undefined
    await withRecordLock(
      staff.payload,
      'lessons',
      input.id,
      async () => {
        const stored = await staff.payload.findByID({ collection: 'lessons', id: input.id!, depth: 0, disableErrors: true, ...as(staff) })
        if (!stored) throw new Error('This lesson no longer exists.')
        if (stored.updatedAt !== input.version) throw new Error(CHANGED)
        return stored
      },
      async (context) => {
        // The lesson id never changes: it is how the app finds the lesson.
        const updated = await staff.payload.update({ collection: 'lessons', id: input.id!, data: { status: input.status as Status, doc: input.doc as never }, context, ...as(staff) })
        out = { id: updated.id, version: updated.updatedAt }
      },
    )
    return out!
  }, 'admin', 'editor', 'reviewer')
  revalidatePath('/lessons')
  return result
}

export async function deleteLesson(id: number, version: string) {
  const result = await act(async (staff) => {
    await withRecordLock(
      staff.payload,
      'lessons',
      id,
      async () => {
        const stored = await staff.payload.findByID({ collection: 'lessons', id, depth: 0, disableErrors: true, ...as(staff) })
        if (!stored || stored.updatedAt !== version) throw new Error(CHANGED)
        return stored
      },
      async (context) => {
        await staff.payload.delete({ collection: 'lessons', id, context, ...as(staff) })
      },
    )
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
    let out: { id: number; version: string } | undefined
    await withRecordLock(
      staff.payload,
      'practice-sets',
      input.id,
      async () => {
        const stored = await staff.payload.findByID({ collection: 'practice-sets', id: input.id!, depth: 0, disableErrors: true, ...as(staff) })
        if (!stored) throw new Error('This set no longer exists.')
        if (stored.updatedAt !== input.version) throw new Error(CHANGED)
        return stored
      },
      async (context) => {
        const updated = await staff.payload.update({ collection: 'practice-sets', id: input.id!, data, context, ...as(staff) })
        out = { id: updated.id, version: updated.updatedAt }
      },
    )
    return out!
  }, 'admin', 'editor', 'reviewer')
  revalidatePath('/sets')
  return result
}

export async function deleteSet(id: number, version: string) {
  const result = await act(async (staff) => {
    await withRecordLock(
      staff.payload,
      'practice-sets',
      id,
      async () => {
        const stored = await staff.payload.findByID({ collection: 'practice-sets', id, depth: 0, disableErrors: true, ...as(staff) })
        if (!stored || stored.updatedAt !== version) throw new Error(CHANGED)
        return stored
      },
      async (context) => {
        await staff.payload.delete({ collection: 'practice-sets', id, context, ...as(staff) })
      },
    )
  }, 'admin')
  revalidatePath('/sets')
  return result
}

/** Saves one setting (admins only) and pushes the latest saved value while holding its write lock. */
export async function saveSetting(key: string, version: string | null, value: unknown) {
  let pushed: PushResult | null = null
  const result = await act(async (staff) => {
    if (!isSettingKey(key)) throw new Error('Unknown setting.')
    const lockId = settingLockId(key)
    const context: RequestContext = {}
    await lockRecord(staff.payload, context, 'kru-settings', lockId)
    try {
      const found = await staff.payload.find({ collection: 'kru-settings', where: { key: { equals: key } }, limit: 1, depth: 0, ...as(staff) })
      const stored = found.docs[0]
      let savedVersion: string
      let savedValue: unknown
      if (!stored) {
        const created = await staff.payload.create({ collection: 'kru-settings', data: { key, value: value as never }, context, ...as(staff) })
        savedVersion = created.updatedAt
        savedValue = created.value
      } else {
        if (stored.updatedAt !== version) throw new Error(CHANGED)
        const updated = await staff.payload.update({ collection: 'kru-settings', id: stored.id, data: { value: value as never }, context, ...as(staff) })
        savedVersion = updated.updatedAt
        savedValue = updated.value
      }
      // Push inside the lock so concurrent saves cannot push an older value after a newer one.
      pushed = await pushSetting(process.env as Record<string, string | undefined>, key, savedValue)
      return { version: savedVersion }
    } finally {
      await unlockRecord(staff.payload, context, 'kru-settings', lockId)
    }
  }, 'admin')
  revalidatePath('/settings')
  return { ...result, pushed }
}
