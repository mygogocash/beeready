import { isDeepStrictEqual } from 'node:util'

import { APIError, type CollectionConfig, type FieldAccess } from 'payload'

import { anyRole, hasRole } from '../access'
import { IMPORT_KRU_CONTEXT } from '../lib/kru-flags'
import { chunkedFindByIds } from '../lib/query-chunks'
import { fenceWrite, releaseFenced } from '../lib/record-lock'

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/
const idOf = (value: unknown) => (value && typeof value === 'object' ? (value as { id?: unknown }).id : value)

/** Content fields can only be created/edited by admins and editors, and only while draft. */
const contentAccess: { create: FieldAccess; update: FieldAccess } = {
  create: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
  update: ({ req: { user }, doc }) => hasRole(user, 'admin', 'editor') && (doc?.status ?? 'draft') === 'draft',
}

/** Problems in a practice set's question list (empty when fine). */
export function setProblems(questionIds: unknown): string[] {
  if (!Array.isArray(questionIds) || questionIds.length === 0) return ['A set needs at least one question.']
  const problems: string[] = []
  if (!questionIds.every((q) => typeof q === 'string' && q.trim())) problems.push('every question id must be text')
  if (new Set(questionIds).size !== questionIds.length) problems.push('a question is listed twice')
  return problems
}

/**
 * Practice sets (an ordered list of question ids), kept in the CMS like lessons. The ids name
 * questions in the question bank; only published questions can be in a published set.
 */
export const PracticeSets: CollectionConfig = {
  slug: 'practice-sets',
  disableDuplicate: true,
  admin: { useAsTitle: 'setId', defaultColumns: ['setId', 'title', 'status'] },
  access: {
    read: anyRole,
    create: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
    update: ({ req: { user } }) => {
      if (hasRole(user, 'admin', 'reviewer')) return true
      if (hasRole(user, 'editor')) return { status: { equals: 'draft' } }
      return false
    },
    delete: ({ req: { user } }) => hasRole(user, 'admin'),
  },
  hooks: {
    beforeChange: [
      async ({ data, originalDoc, operation, req, context }) => {
        const imported = operation === 'create' && !req.user && context[IMPORT_KRU_CONTEXT] === true
        if (imported) return data
        const prev = operation === 'create' ? 'draft' : (originalDoc?.status ?? 'draft')
        const next = { ...originalDoc, ...data }
        if (typeof next.setId !== 'string' || !SLUG_RE.test(next.setId)) {
          throw new APIError('Set id must contain only lowercase letters, numbers, and hyphens.', 400, null, true)
        }
        if (operation === 'create') {
          data.createdBy = req.user?.id ?? null
          data.lastEditedBy = req.user?.id ?? null
        } else if (
          prev === 'draft' &&
          hasRole(req.user, 'admin', 'editor') &&
          ((data.title !== undefined && data.title !== originalDoc?.title) ||
            (data.questionIds !== undefined && !isDeepStrictEqual(data.questionIds, originalDoc?.questionIds)))
        ) {
          data.lastEditedBy = req.user?.id ?? null
        }
        if (operation === 'update' && prev === 'published' && next.status === 'draft' && !hasRole(req.user, 'admin')) {
          throw new APIError('Only an admin can unpublish a set.', 403, null, true)
        }
        const problems = setProblems(next.questionIds)
        if (problems.length) throw new APIError(problems.join('; ') + '.', 400, null, true)
        if (next.status === 'published') {
          if ((operation === 'create' || prev !== 'published') && !hasRole(req.user, 'admin', 'reviewer')) {
            throw new APIError('Only an admin or reviewer can publish a set.', 403, null, true)
          }
          if (operation === 'create') {
            throw new APIError('A new set starts as a draft.', 400, null, true)
          }
          const ids = next.questionIds as string[]
          const foundDocs = await chunkedFindByIds(
            (chunk) =>
              req.payload.find({
                collection: 'questions',
                where: { questionId: { in: chunk }, status: { equals: 'published' } },
                limit: chunk.length,
                depth: 0,
                select: { questionId: true },
                req,
                overrideAccess: true,
              }),
            ids,
            80,
          )
          const have = new Set(foundDocs.map((d) => d.questionId))
          const missing = ids.filter((id) => !have.has(id))
          if (missing.length) throw new APIError(`Cannot publish: these questions are not published: ${missing.join(', ')}.`, 400, null, true)
          if (operation === 'update' && prev !== 'published' && req.user?.id != null) {
            const authorId = idOf(originalDoc?.createdBy)
            const editorId = idOf(data.lastEditedBy ?? originalDoc?.lastEditedBy)
            if (req.user.id === authorId || req.user.id === editorId) {
              throw new APIError('Nobody can publish a set they wrote or last edited; another reviewer or admin must approve it.', 403, null, true)
            }
          }
        }
        return data
      },
      async ({ data, operation, originalDoc, req, context }) => {
        if (operation === 'update' && originalDoc?.id != null) await fenceWrite(req.payload, context, 'practice-sets', Number(originalDoc.id))
        return data
      },
    ],
    afterChange: [
      async ({ doc, operation, req, context }) => {
        if (operation === 'update') await releaseFenced(req.payload, context, 'practice-sets')
        return doc
      },
    ],
    beforeDelete: [
      async ({ id, req, context }) => {
        await fenceWrite(req.payload, context, 'practice-sets', Number(id))
      },
    ],
    afterDelete: [
      async ({ req, context }) => {
        await releaseFenced(req.payload, context, 'practice-sets')
      },
    ],
    afterError: [
      async ({ req }) => {
        await releaseFenced(req.payload, req.context, 'practice-sets')
      },
    ],
    afterOperation: [
      async ({ req, result }) => {
        await releaseFenced(req.payload, req.context, 'practice-sets')
        return result
      },
    ],
  },
  fields: [
    {
      name: 'setId',
      type: 'text',
      required: true,
      unique: true,
      access: { create: ({ req: { user } }) => hasRole(user, 'admin', 'editor'), update: () => false },
      validate: (value: unknown) =>
        typeof value === 'string' && SLUG_RE.test(value) ? true : 'Set id must contain only lowercase letters, numbers, and hyphens.',
      admin: { description: 'The set id in the catalog, e.g. a-english-1. Never changes.' },
    },
    { name: 'title', type: 'text', required: true, access: contentAccess },
    { name: 'status', type: 'select', required: true, defaultValue: 'draft', options: ['draft', 'published'], index: true },
    { name: 'questionIds', type: 'json', required: true, access: contentAccess, admin: { description: 'Ordered question ids (a list of text).' } },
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
