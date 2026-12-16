/**
 * The ครูผู้ช่วย lessons and practice sets: copied from content/kru into the CMS (`import:kru`),
 * and the published CMS content turned back into the files the app reads (the studio's export
 * preview). Node.js/Bun only for the import (it reads files).
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import type { LessonDoc } from '@beeready/shared'
import type { Payload, PayloadRequest } from 'payload'

import { IMPORT_KRU_CONTEXT } from './kru-flags'
import { SETTING_KEYS, defaultSetting } from './kru-settings'
import { REPO_ROOT } from './pack-files'

const KRU_DIR = path.join(REPO_ROOT, 'content', 'kru')

type SetsFile = { version: number; sets: Record<string, string[]> }

/** Creates the lessons and sets of content/kru that the CMS does not have yet, as published. Idempotent. */
export async function importKruContent(payload: Payload) {
  const report = { lessons: 0, sets: 0, existing: 0 }
  const lessonDir = path.join(KRU_DIR, 'lessons')
  for (const file of readdirSync(lessonDir).filter((f) => f.endsWith('.json')).sort()) {
    const doc = JSON.parse(readFileSync(path.join(lessonDir, file), 'utf8')) as LessonDoc
    const found = await payload.find({ collection: 'lessons', where: { lessonId: { equals: doc.id } }, limit: 1, depth: 0, overrideAccess: true })
    if (found.docs.length) {
      report.existing++
      continue
    }
    await payload.create({ collection: 'lessons', data: { lessonId: doc.id, status: 'published', doc: doc as never }, overrideAccess: true, context: { [IMPORT_KRU_CONTEXT]: true } })
    report.lessons++
  }
  const { sets } = JSON.parse(readFileSync(path.join(KRU_DIR, 'sets.json'), 'utf8')) as SetsFile
  for (const [setId, questionIds] of Object.entries(sets)) {
    const found = await payload.find({ collection: 'practice-sets', where: { setId: { equals: setId } }, limit: 1, depth: 0, overrideAccess: true })
    if (found.docs.length) {
      report.existing++
      continue
    }
    await payload.create({ collection: 'practice-sets', data: { setId, title: setId, status: 'published', questionIds }, overrideAccess: true, context: { [IMPORT_KRU_CONTEXT]: true } })
    report.sets++
  }
  return report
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
    /** Official dates and full-set times (the built-in values for a setting nobody has saved). */
    settings: {
      path: 'content/kru/settings.json',
      file: { version: 1, ...Object.fromEntries(SETTING_KEYS.map((k) => [k === 'official-dates' ? 'officialDates' : 'fullSets', saved.get(k) ?? defaultSetting(k)])) },
    },
    sets: {
      path: 'content/kru/sets.json',
      file: { version: 1, sets: Object.fromEntries(sets.docs.map((s) => [s.setId, s.questionIds as string[]])) } satisfies SetsFile,
    },
  }
}
