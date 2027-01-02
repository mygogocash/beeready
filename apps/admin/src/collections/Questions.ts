import { isDeepStrictEqual } from 'node:util'

import type { Catalog } from '@beeready/shared'
import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import { APIError, type Access, type CollectionConfig, type Field, type FieldAccess, type PayloadRequest } from 'payload'

import catalogJson from '../../../app/public/packs/catalog.v1.json'
import { adminField, anyRole, hasRole, roleOf } from '../access'
import { lexicalText, questionTableProblem } from '../lib/packs'
import { fenceWrite, lockRecord, releaseFenced, unlockRecord } from '../lib/record-lock'

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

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

/**
 * Set only by `import:packs` through Payload's local API (`context` cannot come from a request):
 * questions copied from content/packs, which the app already serves, are created as published,
 * with no author.
 */
export const IMPORT_PACKS_CONTEXT = 'importPublishedPacks'

/**
 * Studio guards, set only through the local API (`context` cannot come from a request).
 * EXPECT_VERSION: the `updatedAt` the user was looking at; the write is refused if the question
 * changed since (so an approval applies to the revision the reviewer saw).
 * REQUIRE_DRAFT: a content save; refused once the question has left draft, instead of field
 * access silently keeping the stored content.
 */
export const EXPECT_VERSION_CONTEXT = 'studioExpectVersion'
export const REQUIRE_DRAFT_CONTEXT = 'studioRequireDraft'

export const LOCK_TOKEN_CONTEXT = 'studioLockToken'

const CHANGED = 'This question changed after you opened it. Reload the page to see the latest version.'
const NOT_DRAFT = 'This question is no longer a draft, so your changes were not saved. Reload the page to see it.'

type Drizzle = { all: (query: unknown) => Promise<Record<string, unknown>[]> }
const drizzleOf = (req: PayloadRequest) => (req.payload.db as unknown as { drizzle: Drizzle }).drizzle

/**
 * D1 has no transactions, so question writes share the write_locks table via record-lock.ts.
 * With the lock held, the stored version and status are checked again; no other write can commit
 * in between, and the version only changes when the content does.
 */
async function claimQuestionLock(req: PayloadRequest, context: Record<string, unknown>, id: number, expected: string, draftOnly: boolean) {
  await fenceWrite(req.payload, context, 'questions', id)
  const [row] = await drizzleOf(req).all(sql`SELECT \`updated_at\` AS \`version\`, \`status\` FROM \`questions\` WHERE \`id\` = ${id}`)
  if (draftOnly && row?.status !== 'draft') throw new APIError(NOT_DRAFT, 409, null, true)
  if (row?.version !== expected) throw new APIError(CHANGED, 409, null, true)
}

/**
 * A studio delete takes the same lock, so it cannot remove a question (whose id a new question
 * could then reuse) while a studio save or status move on it is between its check and its write.
 * The caller releases it with releaseQuestionLock.
 */
export async function lockQuestionForDelete(payload: PayloadRequest['payload'], context: Record<string, unknown>, id: number) {
  await lockRecord(payload, context, 'questions', id)
  context[LOCK_TOKEN_CONTEXT] = id
}

/**
 * Releases any lock held by a studio write or delete (hook-taken or caller-taken). Never throws:
 * the write's own result stands, and a lock that could not be deleted expires on its own.
 */
export async function releaseQuestionLock(payload: PayloadRequest['payload'], context: Record<string, unknown>) {
  await releaseFenced(payload, context, 'questions')
  const id = context[LOCK_TOKEN_CONTEXT]
  if (typeof id === 'number') {
    delete context[LOCK_TOKEN_CONTEXT]
    await unlockRecord(payload, context, 'questions', id)
  }
}

/** The catalog's mock exams: a question that names one is exported to that mock's pack. */
export const MOCK_OPTIONS = (catalogJson as unknown as Catalog).exams.flatMap((exam) =>
  (exam.mocks ?? []).map((mock) => ({ label: `${mock.title} (${mock.id})`, value: mock.id })),
)

const idOf = (value: unknown) => (value && typeof value === 'object' ? (value as { id?: unknown }).id : value)
const stemKey = (stem: unknown) => lexicalText(stem).trim().replace(/\s+/g, ' ').toLocaleLowerCase('th')
const REL_FIELDS = new Set<string>(['exam', 'subject', 'topic'])
const CONTENT_FIELDS = ['questionId', 'stem', 'passage', 'table', 'choices', 'explanation', 'hint', 'difficulty', 'exam', 'subject', 'topic', 'mock', 'tags', 'sample'] as const

export const Questions: CollectionConfig = {
  slug: 'questions',
  disableDuplicate: true,
  admin: { useAsTitle: 'questionId', defaultColumns: ['questionId', 'status', 'subject', 'topic', 'mock', 'updatedAt'] },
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
        if (operation === 'update') {
          const expected = req.context[EXPECT_VERSION_CONTEXT]
          const draftOnly = req.context[REQUIRE_DRAFT_CONTEXT] === true
          if (draftOnly && prev !== 'draft') throw new APIError(NOT_DRAFT, 409, null, true)
          if (typeof expected === 'string') {
            if (originalDoc?.updatedAt !== expected) throw new APIError(CHANGED, 409, null, true)
          } else if (draftOnly) {
            throw new APIError('Reload the page and try again.', 409, null, true)
          }
        }
        if (operation === 'create') {
          data.createdBy = req.user?.id ?? null
          data.lastEditedBy = req.user?.id ?? null
        } else if (
          prev === 'draft' &&
          hasRole(req.user, 'admin', 'editor') &&
          CONTENT_FIELDS.some((field) => {
            if (data[field] === undefined) return false
            if (REL_FIELDS.has(field)) return !isDeepStrictEqual(idOf(data[field]), idOf(originalDoc?.[field]))
            return !isDeepStrictEqual(data[field], originalDoc?.[field])
          })
        ) {
          data.lastEditedBy = req.user?.id ?? null
        }
        const imported = operation === 'create' && next === 'published' && !req.user && req.context[IMPORT_PACKS_CONTEXT] === true
        if (operation === 'create' && next === 'published' && !imported) throw new APIError('A new question starts as a draft.', 400, null, true)

        if (next !== prev && !imported) {
          const allowed = MOVES[`${prev}>${next}`]
          if (!allowed) throw new APIError(`A question cannot move from ${prev} to ${next}.`, 400, null, true)
          if (!role || !allowed.includes(role)) {
            throw new APIError(`Only ${allowed.join(' or ')} users may move a question from ${prev} to ${next}.`, 403, null, true)
          }
          const author = idOf(operation === 'create' ? data.createdBy : originalDoc?.createdBy)
          const lastEditor = idOf(operation === 'create' ? data.lastEditedBy : (data.lastEditedBy ?? originalDoc?.lastEditedBy))
          if (
            next === 'published' &&
            req.user?.id != null &&
            ((author != null && String(author) === String(req.user.id)) || (lastEditor != null && String(lastEditor) === String(req.user.id)))
          ) {
            throw new APIError('Nobody can publish a question they wrote or last edited; another reviewer or admin must approve it.', 403, null, true)
          }
        }
        if (next === 'in-review' || next === 'published') {
          const nextExplanation = 'explanation' in data && data.explanation !== undefined ? data.explanation : originalDoc?.explanation
          if (typeof nextExplanation !== 'string' || !nextExplanation.trim()) {
            throw new APIError('An explanation is required before review.', 400, null, true)
          }
          const nextChoices = 'choices' in data && data.choices !== undefined ? data.choices : originalDoc?.choices
          const answers = (Array.isArray(nextChoices) ? nextChoices : []).filter((c: { correct?: boolean | null }) => c.correct)
          if (answers.length !== 1) throw new APIError('Exactly one choice must be correct.', 400, null, true)
        }
        const nextTable = 'table' in data && data.table !== undefined ? data.table : originalDoc?.table
        const tableProblem = questionTableProblem(nextTable)
        if (tableProblem) throw new APIError(`Invalid table: ${tableProblem}.`, 400, null, true)

        let stemHash: string | null | undefined
        if (operation === 'create' || data.stem !== undefined) {
          const stem = stemKey(data.stem ?? originalDoc?.stem)
          if (stem) {
            stemHash = await sha256Hex(stem)
            const existing = await req.payload.find({
              collection: 'questions',
              depth: 0,
              limit: 1,
              where: {
                stemHash: { equals: stemHash },
                ...(originalDoc?.id != null ? { id: { not_equals: originalDoc.id } } : {}),
              },
              select: { questionId: true },
              req,
            })
            if (existing.docs.length > 0) {
              req.payload.logger.warn({ questionId: data.questionId ?? originalDoc?.questionId }, 'Duplicate question stem detected')
            }
          } else {
            stemHash = null
          }
        }
        // Last, after every check that can refuse the write: lock on req.context (NOT the stale
        // destructured `context`, because req.payload.find above calls createLocalReq which
        // replaces req.context with a shallow copy).
        const expected = req.context[EXPECT_VERSION_CONTEXT]
        if (operation === 'update' && originalDoc?.id != null) {
          if (typeof expected === 'string') {
            await claimQuestionLock(req, req.context, Number(originalDoc.id), expected, req.context[REQUIRE_DRAFT_CONTEXT] === true)
          } else {
            await fenceWrite(req.payload, req.context, 'questions', Number(originalDoc.id))
          }
        }
        return { ...data, ...(stemHash !== undefined ? { stemHash } : {}), source: 'original' }
      },
    ],
    afterChange: [
      async ({ doc, operation, req }) => {
        if (operation === 'update') await releaseFenced(req.payload, req.context, 'questions')
        return doc
      },
    ],
    beforeDelete: [
      async ({ id, req }) => {
        if (id != null) await fenceWrite(req.payload, req.context, 'questions', Number(id))
      },
    ],
    afterDelete: [
      async ({ req }) => {
        await releaseFenced(req.payload, req.context, 'questions')
      },
    ],
    afterError: [
      async ({ req }) => {
        await releaseFenced(req.payload, req.context, 'questions')
      },
    ],
    afterOperation: [
      async ({ req, result }) => {
        await releaseFenced(req.payload, req.context, 'questions')
        return result
      },
    ],
  },
  fields: [
    content({ name: 'questionId', type: 'text', required: true, unique: true }),
    content({ name: 'stem', type: 'richText', required: true }),
    {
      name: 'stemHash',
      type: 'text',
      index: true,
      access: { create: () => false, update: () => false },
      admin: { hidden: true, readOnly: true },
    },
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
    content({
      name: 'mock',
      type: 'select',
      options: MOCK_OPTIONS,
      admin: {
        description: "Empty for a practice question, exported to its subject's pack. Choose a mock exam to export the question to that mock exam's pack instead.",
      },
    }),
    content({ name: 'tags', type: 'array', fields: [{ name: 'tag', type: 'text', required: true }] }),
    { name: 'source', type: 'text', defaultValue: 'original', admin: { readOnly: true } },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'draft',
      options: ['draft', 'in-review', 'published'],
      index: true,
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
    {
      name: 'lastEditedBy',
      type: 'relationship',
      relationTo: 'users',
      access: { create: () => false, update: () => false },
      admin: { readOnly: true, position: 'sidebar' },
    },
  ],
}
