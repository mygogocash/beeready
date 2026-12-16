import { APIError, type CollectionConfig } from 'payload'

import { hasRole, anyRole } from '../access'
import { IMPORT_KRU_CONTEXT } from '../lib/kru-flags'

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
        const next = { ...originalDoc, ...data }
        const problems = setProblems(next.questionIds)
        if (problems.length) throw new APIError(problems.join('; ') + '.', 400, null, true)
        if (next.status === 'published') {
          if (context[IMPORT_KRU_CONTEXT] === true) return data
          if ((operation === 'create' || originalDoc?.status !== 'published') && !hasRole(req.user, 'admin', 'reviewer')) {
            throw new APIError('Only an admin or reviewer can publish a set.', 403, null, true)
          }
          const ids = next.questionIds as string[]
          const found = await req.payload.find({
            collection: 'questions',
            where: { questionId: { in: ids }, status: { equals: 'published' } },
            limit: ids.length,
            depth: 0,
            req,
            overrideAccess: true,
          })
          const have = new Set(found.docs.map((d) => d.questionId))
          const missing = ids.filter((id) => !have.has(id))
          if (missing.length) throw new APIError(`Cannot publish: these questions are not published: ${missing.join(', ')}.`, 400, null, true)
        }
        return data
      },
    ],
  },
  fields: [
    { name: 'setId', type: 'text', required: true, unique: true, admin: { description: 'The set id in the catalog, e.g. a-english-1. Never changes.' } },
    { name: 'title', type: 'text', required: true },
    { name: 'status', type: 'select', required: true, defaultValue: 'draft', options: ['draft', 'published'], index: true },
    { name: 'questionIds', type: 'json', required: true, admin: { description: 'Ordered question ids (a list of text).' } },
  ],
  versions: false,
}
