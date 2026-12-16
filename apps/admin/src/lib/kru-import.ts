/**
 * The ครูผู้ช่วย lessons and practice sets: copied from content/kru into the CMS (`import:kru`).
 * Node.js/Bun only (it reads files); the Worker never imports this.
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import type { LessonDoc } from '@beeready/shared'
import type { Payload } from 'payload'

import { IMPORT_KRU_CONTEXT } from './kru-flags'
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

