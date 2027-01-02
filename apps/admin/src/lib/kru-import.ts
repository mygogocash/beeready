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
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/

type SetsFile = { version: number; sets: Record<string, string[]> }
type KruQuestionsFile = { id: string; version: number; sample?: boolean; questions: KeyedQuestion[] }

async function ensureKruCatalog(payload: Payload) {
  const [existingExams, existingSubjects, existingTopics] = await Promise.all([
    payload.find({ collection: 'exams', pagination: false, depth: 0, select: { examId: true }, overrideAccess: true }),
    payload.find({ collection: 'subjects', pagination: false, depth: 0, select: { subjectId: true }, overrideAccess: true }),
    payload.find({ collection: 'topics', pagination: false, depth: 0, select: { topicId: true }, overrideAccess: true }),
  ])
  const examByCode = new Map(existingExams.docs.map((d) => [d.examId, d.id]))
  const subjectIds = new Map(existingSubjects.docs.map((d) => [d.subjectId, d.id]))
  const topicIds = new Map(existingTopics.docs.map((d) => [d.topicId, d.id]))

  let examId = examByCode.get(KRU_CATALOG.examId)
  if (examId === undefined) {
    const examDoc = await payload.create({
      collection: 'exams',
      data: { examId: KRU_CATALOG.examId, title: KRU_CATALOG.title, available: true },
      overrideAccess: true,
    })
    examId = examDoc.id
  }

  for (const part of KRU_CATALOG.parts) {
    for (const s of part.subjects) {
      let subId = subjectIds.get(s.id)
      if (subId === undefined) {
        const subDoc = await payload.create({
          collection: 'subjects',
          data: {
            subjectId: s.id,
            exam: examId,
            title: s.title,
            shortTitle: s.shortTitle,
            fullMarks: s.fullMarks,
            questionCount: s.fullMarks,
            passPct: s.passPct ?? KRU_CATALOG.passPct,
          },
          overrideAccess: true,
        })
        subId = subDoc.id
        subjectIds.set(s.id, subId)
      }
      for (const t of s.topics) {
        if (!topicIds.has(t.id)) {
          const topicDoc = await payload.create({
            collection: 'topics',
            data: { topicId: t.id, subject: subId, title: t.title },
            overrideAccess: true,
          })
          topicIds.set(t.id, topicDoc.id)
        }
      }
    }
  }
  return { examId, subjectIds, topicIds }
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
    const [{ examId, subjectIds, topicIds }, existingQuestions] = await Promise.all([
      ensureKruCatalog(payload),
      payload.find({ collection: 'questions', pagination: false, depth: 0, select: { questionId: true }, overrideAccess: true }),
    ])
    const existingQuestionIds = new Set(existingQuestions.docs.map((d) => d.questionId))
    for (const file of readdirSync(questionsDir).filter((f) => f.endsWith('.json')).sort()) {
      const parsed = JSON.parse(readFileSync(path.join(questionsDir, file), 'utf8')) as KruQuestionsFile
      for (const q of parsed.questions) {
        if (typeof q.id !== 'string' || !SLUG_RE.test(q.id)) {
          throw new Error(`${file}: invalid question id ${String(q.id)} (must match ${SLUG_RE})`)
        }
        if (existingQuestionIds.has(q.id)) {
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
        existingQuestionIds.add(q.id)
        report.questions++
      }
    }
  }

  const lessonDir = options.lessonsDir ? path.resolve(options.lessonsDir) : path.join(KRU_DIR, 'lessons')
  if (options.lessonsDir && !existsSync(lessonDir)) {
    throw new Error(`Lessons directory not found: ${lessonDir}`)
  }
  if (existsSync(lessonDir)) {
    const existingLessons = await payload.find({ collection: 'lessons', pagination: false, depth: 0, select: { lessonId: true }, overrideAccess: true })
    const existingLessonIds = new Set(existingLessons.docs.map((d) => d.lessonId))
    for (const file of readdirSync(lessonDir).filter((f) => f.endsWith('.json')).sort()) {
      const parsed = JSON.parse(readFileSync(path.join(lessonDir, file), 'utf8')) as LessonDoc | { doc: LessonDoc }
      const doc = 'doc' in parsed && parsed.doc && typeof parsed.doc === 'object' ? parsed.doc : (parsed as LessonDoc)
      if (typeof doc.id !== 'string' || !SLUG_RE.test(doc.id)) {
        throw new Error(`${file}: invalid lesson id ${String(doc.id)} (must match ${SLUG_RE})`)
      }
      const problems = validateLesson(doc)
      if (problems.length > 0) {
        throw new Error(`${file}: invalid lesson doc: ${problems.join('; ')}`)
      }
      if (existingLessonIds.has(doc.id)) {
        report.existing++
        continue
      }
      await payload.create({ collection: 'lessons', data: { lessonId: doc.id, status: 'published', doc: doc as never }, overrideAccess: true, context: { [IMPORT_KRU_CONTEXT]: true } })
      existingLessonIds.add(doc.id)
      report.lessons++
    }
  }

  const { sets } = JSON.parse(readFileSync(path.join(KRU_DIR, 'sets.json'), 'utf8')) as SetsFile
  const existingSets = await payload.find({ collection: 'practice-sets', pagination: false, depth: 0, select: { setId: true }, overrideAccess: true })
  const existingSetIds = new Set(existingSets.docs.map((d) => d.setId))
  for (const [setId, questionIds] of Object.entries(sets)) {
    if (!SLUG_RE.test(setId)) {
      throw new Error(`sets.json: invalid set id ${setId} (must match ${SLUG_RE})`)
    }
    if (existingSetIds.has(setId)) {
      report.existing++
      continue
    }
    await payload.create({ collection: 'practice-sets', data: { setId, title: setId, status: 'published', questionIds }, overrideAccess: true, context: { [IMPORT_KRU_CONTEXT]: true } })
    existingSetIds.add(setId)
    report.sets++
  }
  return report
}

