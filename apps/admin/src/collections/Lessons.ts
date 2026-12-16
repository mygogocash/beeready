import { APIError, type CollectionConfig } from 'payload'

import { type LessonDoc, validateLesson } from '@beeready/shared'

import { hasRole, anyRole } from '../access'
import { IMPORT_KRU_CONTEXT } from '../lib/kru-flags'

/** Parses and checks the lesson text (the same rules the app uses); returns the problems, if any. */
export function lessonProblems(lessonId: unknown, doc: unknown): string[] {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['The lesson text must be an object.']
  const lesson = doc as LessonDoc
  const problems = validateLesson(lesson)
  if (lesson.id !== lessonId) problems.push(`the text's id (${String(lesson.id)}) must equal the lesson id (${String(lessonId)})`)
  return problems
}

/**
 * Lessons (the knowledge pages), kept in the CMS so staff write them in the studio instead of in
 * content/kru. `doc` is the LessonDoc (packages/shared/src/kru/lesson.ts). Editors write drafts and
 * edit them; an admin or reviewer publishes. Published lessons are exported with the packs.
 */
export const Lessons: CollectionConfig = {
  slug: 'lessons',
  admin: { useAsTitle: 'lessonId', defaultColumns: ['lessonId', 'status', 'updatedAt'] },
  access: {
    read: anyRole,
    create: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
    // Editors change only drafts; admins and reviewers change any lesson (to publish or send back).
    update: ({ req: { user } }) => {
      if (hasRole(user, 'admin', 'reviewer')) return true
      if (hasRole(user, 'editor')) return { status: { equals: 'draft' } }
      return false
    },
    delete: ({ req: { user } }) => hasRole(user, 'admin'),
  },
  hooks: {
    beforeChange: [
      ({ data, originalDoc, operation, req, context }) => {
        // The import copies the app's own lessons, which are already live.
        if (context[IMPORT_KRU_CONTEXT] === true) return data
        const next = { ...originalDoc, ...data }
        // Publishing is for admins and reviewers; an editor's lesson stays a draft.
        if (next.status === 'published' && (operation === 'create' || originalDoc?.status !== 'published') && !hasRole(req.user, 'admin', 'reviewer')) {
          throw new APIError('Only an admin or reviewer can publish a lesson.', 403, null, true)
        }
        if (next.doc && (next.doc as { id?: unknown }).id !== next.lessonId) {
          throw new APIError(`The text's id (${String((next.doc as { id?: unknown }).id)}) must equal the lesson id (${String(next.lessonId)}).`, 400, null, true)
        }
        if (next.status === 'published') {
          const problems = lessonProblems(next.lessonId, next.doc)
          if (problems.length) throw new APIError(`Cannot publish: ${problems.join('; ')}.`, 400, null, true)
        }
        return data
      },
    ],
  },
  fields: [
    { name: 'lessonId', type: 'text', required: true, unique: true, admin: { description: 'The lesson id in the catalog, e.g. a-an-math. Never changes.' } },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'draft',
      options: ['draft', 'published'],
      index: true,
    },
    {
      name: 'doc',
      type: 'json',
      required: true,
      // A draft may be unfinished: only its shape is checked here, the full rules run on publish.
      validate: (value: unknown) => {
        const doc = value as { id?: unknown; sections?: unknown } | null | undefined
        if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return 'The lesson text must be an object.'
        if (typeof doc.id !== 'string' || !Array.isArray(doc.sections)) return 'The lesson text needs an id and a list of sections.'
        return true
      },
    },
  ],
  versions: false,
}
