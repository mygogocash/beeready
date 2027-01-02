import { isDeepStrictEqual } from 'node:util'

import { APIError, type CollectionConfig, type FieldAccess } from 'payload'

import { type LessonDoc, validateLesson } from '@beeready/shared'

import { anyRole, hasRole } from '../access'
import { IMPORT_KRU_CONTEXT } from '../lib/kru-flags'
import { fenceWrite, releaseFenced } from '../lib/record-lock'

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/
const idOf = (value: unknown) => (value && typeof value === 'object' ? (value as { id?: unknown }).id : value)

/** Content fields can only be created/edited by admins and editors, and only while draft. */
const contentAccess: { create: FieldAccess; update: FieldAccess } = {
  create: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
  update: ({ req: { user }, doc }) => hasRole(user, 'admin', 'editor') && (doc?.status ?? 'draft') === 'draft',
}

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
 * edit them; an admin or reviewer publishes (never their own draft or edit); only admins unpublish.
 */
export const Lessons: CollectionConfig = {
  slug: 'lessons',
  disableDuplicate: true,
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
        const imported = operation === 'create' && !req.user && context[IMPORT_KRU_CONTEXT] === true
        if (imported) return data
        const prev = operation === 'create' ? 'draft' : (originalDoc?.status ?? 'draft')
        const next = { ...originalDoc, ...data }
        if (typeof next.lessonId !== 'string' || !SLUG_RE.test(next.lessonId)) {
          throw new APIError('Lesson id must contain only lowercase letters, numbers, and hyphens.', 400, null, true)
        }
        if (operation === 'create') {
          data.createdBy = req.user?.id ?? null
          data.lastEditedBy = req.user?.id ?? null
        } else if (prev === 'draft' && hasRole(req.user, 'admin', 'editor') && data.doc !== undefined && !isDeepStrictEqual(data.doc, originalDoc?.doc)) {
          data.lastEditedBy = req.user?.id ?? null
        }
        // Unpublishing is admin-only.
        if (operation === 'update' && prev === 'published' && next.status === 'draft' && !hasRole(req.user, 'admin')) {
          throw new APIError('Only an admin can unpublish a lesson.', 403, null, true)
        }
        // Publishing is for admins and reviewers; an editor's lesson stays a draft.
        if (next.status === 'published' && (operation === 'create' || prev !== 'published') && !hasRole(req.user, 'admin', 'reviewer')) {
          throw new APIError('Only an admin or reviewer can publish a lesson.', 403, null, true)
        }
        if (operation === 'create' && next.status === 'published') {
          throw new APIError('A new lesson starts as a draft.', 400, null, true)
        }
        if (next.doc && (next.doc as { id?: unknown }).id !== next.lessonId) {
          throw new APIError(`The text's id (${String((next.doc as { id?: unknown }).id)}) must equal the lesson id (${String(next.lessonId)}).`, 400, null, true)
        }
        if (next.status === 'published') {
          const problems = lessonProblems(next.lessonId, next.doc)
          if (problems.length) throw new APIError(`Cannot publish: ${problems.join('; ')}.`, 400, null, true)
          if (operation === 'update' && prev !== 'published' && req.user?.id != null) {
            const authorId = idOf(originalDoc?.createdBy)
            const editorId = idOf(data.lastEditedBy ?? originalDoc?.lastEditedBy)
            if (req.user.id === authorId || req.user.id === editorId) {
              throw new APIError('Nobody can publish a lesson they wrote or last edited; another reviewer or admin must approve it.', 403, null, true)
            }
          }
        }
        return data
      },
      async ({ data, operation, originalDoc, req, context }) => {
        if (operation === 'update' && originalDoc?.id != null) await fenceWrite(req.payload, context, 'lessons', Number(originalDoc.id))
        return data
      },
    ],
    afterChange: [
      async ({ doc, operation, req, context }) => {
        if (operation === 'update') await releaseFenced(req.payload, context, 'lessons')
        return doc
      },
    ],
    beforeDelete: [
      async ({ id, req, context }) => {
        await fenceWrite(req.payload, context, 'lessons', Number(id))
      },
    ],
    afterDelete: [
      async ({ req, context }) => {
        await releaseFenced(req.payload, context, 'lessons')
      },
    ],
    afterError: [
      async ({ req }) => {
        await releaseFenced(req.payload, req.context, 'lessons')
      },
    ],
    afterOperation: [
      async ({ req, result }) => {
        await releaseFenced(req.payload, req.context, 'lessons')
        return result
      },
    ],
  },
  fields: [
    {
      name: 'lessonId',
      type: 'text',
      required: true,
      unique: true,
      access: { create: ({ req: { user } }) => hasRole(user, 'admin', 'editor'), update: () => false },
      validate: (value: unknown) =>
        typeof value === 'string' && SLUG_RE.test(value) ? true : 'Lesson id must contain only lowercase letters, numbers, and hyphens.',
      admin: { description: 'The lesson id in the catalog, e.g. a-an-math. Never changes.' },
    },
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
      access: contentAccess,
      // A draft may be unfinished: only its shape is checked here, the full rules run on publish.
      validate: (value: unknown) => {
        const doc = value as { id?: unknown; sections?: unknown } | null | undefined
        if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return 'The lesson text must be an object.'
        if (typeof doc.id !== 'string' || !Array.isArray(doc.sections)) return 'The lesson text needs an id and a list of sections.'
        return true
      },
    },
    {
      name: 'createdBy',
      type: 'relationship',
      relationTo: 'users',
      access: { create: () => false, update: () => false },
      admin: { readOnly: true, position: 'sidebar' },
    },
    {
      name: 'lastEditedBy',
      type: 'relationship',
      relationTo: 'users',
      access: { create: () => false, update: () => false },
      admin: { readOnly: true, position: 'sidebar' },
    },
  ],
  versions: false,
}
