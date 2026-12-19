/**
 * The ครูผู้ช่วย questions, lessons and practice sets: copied from content/kru into the CMS (`import:kru`).
 * Node.js/Bun only (it reads files); the Worker never imports this.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { KRU_CATALOG, type KeyedQuestion, type LessonDoc, validateLesson } from '@beeready/shared'
import type { Payload } from 'payload'

import { IMPORT_PACKS_CONTEXT } from '../collections/Questions'
import type { Question } from '../payload-types'
import { IMPORT_KRU_CONTEXT } from './kru-flags'
import { REPO_ROOT } from './pack-files'
import { toCmsFields } from './packs'

const KRU_DIR = path.join(REPO_ROOT, 'content', 'kru')

type SetsFile = { version: number; sets: Record<string, string[]> }
type KruQuestionsFile = { id: string; version: number; sample?: boolean; questions: KeyedQuestion[] }

async function ensureKruCatalog(payload: Payload) {
  const existingExams = await payload.find({ collection: 'exams', where: { examId: { equals: KRU_CATALOG.examId } }, limit: 1, depth: 0, overrideAccess: true })
  const examDoc =
    existingExams.docs[0] ??
    (await payload.create({
      collection: 'exams',
      data: { examId: KRU_CATALOG.examId, title: KRU_CATALOG.title, available: true },
      overrideAccess: true,
    }))
  const subjectIds = new Map<string, number>()
  const topicIds = new Map<string, number>()

  for (const part of KRU_CATALOG.parts) {
    for (const s of part.subjects) {
      const foundSub = await payload.find({ collection: 'subjects', where: { subjectId: { equals: s.id } }, limit: 1, depth: 0, overrideAccess: true })
      const subDoc =
        foundSub.docs[0] ??
        (await payload.create({
          collection: 'subjects',
          data: {
            subjectId: s.id,
            exam: examDoc.id,
            title: s.title,
            shortTitle: s.shortTitle,
            fullMarks: s.fullMarks,
            questionCount: s.fullMarks,
            passPct: s.passPct ?? KRU_CATALOG.passPct,
          },
          overrideAccess: true,
        }))
      subjectIds.set(s.id, subDoc.id)
      for (const t of s.topics) {
        const foundTopic = await payload.find({ collection: 'topics', where: { topicId: { equals: t.id } }, limit: 1, depth: 0, overrideAccess: true })
        const topicDoc =
          foundTopic.docs[0] ??
          (await payload.create({
            collection: 'topics',
            data: { topicId: t.id, subject: subDoc.id, title: t.title },
            overrideAccess: true,
          }))
        topicIds.set(t.id, topicDoc.id)
      }
    }
  }
  return { examId: examDoc.id, subjectIds, topicIds }
}

export interface ImportKruOptions {
  /** Optional directory containing LessonDoc or KruR2LessonFile JSONs (default: `content/kru/lessons`). */
  lessonsDir?: string
}

/**
 * Creates the questions, lessons and sets of content/kru (plus optional external `lessonsDir`)
 * that the CMS does not have yet, as published (questions before sets so sets can be
 * edited/republished without missing refs). Idempotent.
 */
export async function importKruContent(payload: Payload, options: ImportKruOptions = {}) {
  const report = { questions: 0, lessons: 0, sets: 0, existing: 0 }

  const questionsDir = path.join(KRU_DIR, 'questions')
  if (existsSync(questionsDir)) {
    const { examId, subjectIds, topicIds } = await ensureKruCatalog(payload)
    for (const file of readdirSync(questionsDir).filter((f) => f.endsWith('.json')).sort()) {
      const parsed = JSON.parse(readFileSync(path.join(questionsDir, file), 'utf8')) as KruQuestionsFile
      for (const q of parsed.questions) {
        const found = await payload.find({ collection: 'questions', where: { questionId: { equals: q.id } }, limit: 1, depth: 0, overrideAccess: true })
        if (found.docs.length) {
          report.existing++
          continue
        }
        const subject = subjectIds.get(q.subjectId)
        const topic = topicIds.get(q.topicId)
        if (subject === undefined || topic === undefined) {
          throw new Error(`${q.id}: unknown subject ${q.subjectId} or topic ${q.topicId} in ${KRU_CATALOG.examId}`)
        }
        const fields = toCmsFields(q)
        await payload.create({
          collection: 'questions',
          context: { [IMPORT_PACKS_CONTEXT]: true },
          overrideAccess: true,
          data: {
            ...fields,
            stem: fields.stem as Question['stem'],
            table: fields.table as unknown as Question['table'],
            difficulty: 'medium',
            exam: examId,
            subject,
            topic,
            mock: null,
            source: 'original',
            status: 'published',
            sample: Boolean(q.sample ?? parsed.sample ?? true),
            reportedByUsers: 0,
          },
        })
        report.questions++
      }
    }
  }

  const lessonDir = options.lessonsDir ? path.resolve(options.lessonsDir) : path.join(KRU_DIR, 'lessons')
  if (options.lessonsDir && !existsSync(lessonDir)) {
    throw new Error(`Lessons directory not found: ${lessonDir}`)
  }
  if (existsSync(lessonDir)) {
    for (const file of readdirSync(lessonDir).filter((f) => f.endsWith('.json')).sort()) {
      const parsed = JSON.parse(readFileSync(path.join(lessonDir, file), 'utf8')) as LessonDoc | { doc: LessonDoc }
      const doc = 'doc' in parsed && parsed.doc && typeof parsed.doc === 'object' ? parsed.doc : (parsed as LessonDoc)
      const problems = validateLesson(doc)
      if (problems.length > 0) {
        throw new Error(`${file}: invalid lesson doc: ${problems.join('; ')}`)
      }
      const found = await payload.find({ collection: 'lessons', where: { lessonId: { equals: doc.id } }, limit: 1, depth: 0, overrideAccess: true })
      if (found.docs.length) {
        report.existing++
        continue
      }
      await payload.create({ collection: 'lessons', data: { lessonId: doc.id, status: 'published', doc: doc as never }, overrideAccess: true, context: { [IMPORT_KRU_CONTEXT]: true } })
      report.lessons++
    }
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

