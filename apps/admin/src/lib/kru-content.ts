/**
 * The ครูผู้ช่วย published CMS content turned back into the files the app reads (the studio's
 * export preview). Runs in the Worker: no file access here; the file import is kru-import.ts.
 */
import type { LessonDoc } from '@beeready/shared'
import type { PayloadRequest } from 'payload'
import type { Payload } from 'payload'

import { SETTING_KEYS, type SettingKey, defaultSetting } from './kru-settings'

type SetsFile = { version: number; sets: Record<string, string[]> }

const SETTING_FIELD: Record<SettingKey, string> = {
  'official-dates': 'officialDates',
  'full-sets': 'fullSets',
  pricing: 'pricing',
  promo: 'promo',
  sessions: 'sessions',
  learning: 'learning',
  'set-rules': 'setRules',
}

/** The files the published lessons and sets would write to content/kru. Writes nothing. */
export async function kruExportPreview(payload: Payload, user: PayloadRequest['user']) {
  const [lessons, sets, settings] = await Promise.all([
    payload.find({ collection: 'lessons', where: { status: { equals: 'published' } }, sort: 'lessonId', pagination: false, depth: 0, user, overrideAccess: false }),
    payload.find({ collection: 'practice-sets', where: { status: { equals: 'published' } }, sort: 'setId', pagination: false, depth: 0, user, overrideAccess: false }),
    payload.find({ collection: 'kru-settings', pagination: false, depth: 0, user, overrideAccess: false }),
  ])
  const saved = new Map(settings.docs.map((r) => [r.key, r.value]))
  return {
    lessons: lessons.docs.map((l) => ({ path: `content/kru/lessons/${l.lessonId}.json`, doc: l.doc as unknown as LessonDoc })),
    /** All exam & app settings (built-in values for any setting nobody has saved yet). */
    settings: {
      path: 'content/kru/settings.json',
      file: { version: 1, ...Object.fromEntries(SETTING_KEYS.map((k) => [SETTING_FIELD[k], saved.get(k) ?? defaultSetting(k)])) },
    },
    sets: {
      path: 'content/kru/sets.json',
      file: { version: 1, sets: Object.fromEntries(sets.docs.map((s) => [s.setId, s.questionIds as string[]])) } satisfies SetsFile,
    },
  }
}
