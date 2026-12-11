import { APIError, type Access, type CollectionConfig, type Field, type FieldAccess } from 'payload'

import { adminField, anyRole, hasRole, roleOf } from '../access'
import { lexicalText } from '../lib/packs'

type Status = 'draft' | 'in-review' | 'published'

/**
 * Which questions a role may change at all: admins any; editors only drafts; reviewers only
 * questions in review. The status moves themselves are checked in the beforeChange hook.
 */
const canUpdate: Access = ({ req: { user } }) => {
  if (hasRole(user, 'admin')) return true
  if (hasRole(user, 'editor')) return { status: { equals: 'draft' } }
  if (hasRole(user, 'reviewer')) return { status: { equals: 'in-review' } }
  return false
}

/** Question content is written by editors and admins, and only while the question is a draft. */
const contentAccess: { create: FieldAccess; update: FieldAccess } = {
  create: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
  update: ({ req: { user }, doc }) => hasRole(user, 'admin', 'editor') && ((doc?.status as Status | undefined) ?? 'draft') === 'draft',
}
const content = (field: Field): Field => ({ ...field, access: contentAccess }) as Field

/** Allowed status moves and the roles that may make them. */
const MOVES: Record<string, readonly ('admin' | 'editor' | 'reviewer')[]> = {
  'draft>in-review': ['admin', 'editor'], // send for review
  'in-review>published': ['admin', 'reviewer'], // approve (publish)
  'in-review>draft': ['admin', 'reviewer'], // send back
  'published>draft': ['admin'], // unpublish, to revise it
}

const idOf = (value: unknown) => (value && typeof value === 'object' ? (value as { id?: unknown }).id : value)
const stemKey = (stem: unknown) => lexicalText(stem).trim().replace(/\s+/g, ' ').toLocaleLowerCase('th')

export const Questions: CollectionConfig = {
  slug: 'questions',
  admin: { useAsTitle: 'questionId', defaultColumns: ['questionId', 'status', 'topic', 'difficulty', 'updatedAt'] },
  access: {
    read: anyRole,
    create: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
    update: canUpdate,
    delete: ({ req: { user } }) => hasRole(user, 'admin'),
  },
  hooks: {
    beforeChange: [
      async ({ data, operation, originalDoc, req }) => {
        const role = roleOf(req.user)
        const prev: Status = operation === 'create' ? 'draft' : (originalDoc?.status ?? 'draft')
        const next: Status = data.status ?? prev
        if (operation === 'create') data.createdBy = req.user?.id ?? null
        if (operation === 'create' && next === 'published') throw new APIError('A new question starts as a draft.', 400, null, true)

        if (next !== prev) {
          const allowed = MOVES[`${prev}>${next}`]
          if (!allowed) throw new APIError(`A question cannot move from ${prev} to ${next}.`, 400, null, true)
          if (!role || !allowed.includes(role)) {
            throw new APIError(`Only ${allowed.join(' or ')} users may move a question from ${prev} to ${next}.`, 403, null, true)
          }
          const author = idOf(operation === 'create' ? data.createdBy : originalDoc?.createdBy)
          if (next === 'published' && author != null && author === req.user?.id) {
            throw new APIError('Nobody can publish a question they wrote; another reviewer or admin must approve it.', 403, null, true)
          }
        }
        if (next === 'in-review' || next === 'published') {
          if (!(data.explanation ?? originalDoc?.explanation)?.trim()) throw new APIError('An explanation is required before review.', 400, null, true)
          const answers = (data.choices ?? originalDoc?.choices ?? []).filter((c: { correct?: boolean | null }) => c.correct)
          if (answers.length !== 1) throw new APIError('Exactly one choice must be correct.', 400, null, true)
        }

        const stem = stemKey(data.stem ?? originalDoc?.stem)
        if (stem) {
          const existing = await req.payload.find({ collection: 'questions', pagination: false, depth: 0, req })
          if (existing.docs.some((q) => q.id !== originalDoc?.id && stemKey(q.stem) === stem)) {
            req.payload.logger.warn({ questionId: data.questionId ?? originalDoc?.questionId }, 'Duplicate question stem detected')
          }
        }
        return { ...data, source: 'original' }
      },
    ],
  },
  fields: [
    content({ name: 'questionId', type: 'text', required: true, unique: true }),
    content({ name: 'stem', type: 'richText', required: true }),
    content({ name: 'passage', type: 'textarea' }),
    content({ name: 'table', type: 'json' }),
    content({
      name: 'choices',
      type: 'array',
      minRows: 2,
      required: true,
      fields: [
        { name: 'text', type: 'text', required: true },
        { name: 'correct', type: 'checkbox', defaultValue: false },
      ],
    }),
    content({ name: 'explanation', type: 'textarea' }),
    content({ name: 'hint', type: 'textarea' }),
    content({ name: 'difficulty', type: 'select', required: true, defaultValue: 'medium', options: ['easy', 'medium', 'hard'] }),
    content({ name: 'exam', type: 'relationship', relationTo: 'exams', required: true }),
    content({ name: 'subject', type: 'relationship', relationTo: 'subjects', required: true }),
    content({ name: 'topic', type: 'relationship', relationTo: 'topics', required: true }),
    content({ name: 'tags', type: 'array', fields: [{ name: 'tag', type: 'text', required: true }] }),
    { name: 'source', type: 'text', defaultValue: 'original', admin: { readOnly: true } },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'draft',
      options: ['draft', 'in-review', 'published'],
      admin: {
        position: 'sidebar',
        description: 'Editors send drafts for review. Reviewers and admins publish or send back; nobody publishes a question they wrote. Only admins unpublish.',
      },
    },
    content({ name: 'sample', type: 'checkbox', defaultValue: true }),
    { name: 'reportedByUsers', type: 'number', defaultValue: 0, min: 0, access: { create: adminField, update: adminField }, admin: { readOnly: true } },
    {
      name: 'createdBy',
      type: 'relationship',
      relationTo: 'users',
      // Set by the hook from the signed-in user; never from the request.
      access: { create: () => false, update: () => false },
      admin: { readOnly: true, position: 'sidebar' },
    },
  ],
}
