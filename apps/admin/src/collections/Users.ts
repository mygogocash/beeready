import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import { APIError, type Access, type CollectionConfig, type PayloadRequest, addDataAndFileToRequest, headersWithCors, registerFirstUserOperation } from 'payload'

import { ROLES, adminField, adminOnly, hasRole, roleOf } from '../access'
import { fenceWrite, lockRecord, releaseFenced, unlockRecord } from '../lib/record-lock'

/** Server-only context flag set by staff.ts:updateMyAccount after provePassword succeeds. */
export const PASSWORD_PROVEN_CONTEXT = 'staffPasswordProven'
const PASSWORD_CHANGED_CONTEXT = 'staffPasswordChanged'

/** Admins: every user. Editors and reviewers: only themselves. */
const selfOrAdmin: Access = ({ req: { user } }) => {
  if (hasRole(user, 'admin')) return true
  if (!user || !roleOf(user)) return false
  return { id: { equals: user.id } }
}

const countAdmins = async (req: PayloadRequest) =>
  (await req.payload.count({ collection: 'users', where: { role: { equals: 'admin' } }, req })).totalDocs

function parseUserId(id: unknown): number {
  const numId = typeof id === 'number' ? id : typeof id === 'string' && id.trim() !== '' ? Number(id) : NaN
  if (!Number.isInteger(numId) || numId <= 0) {
    throw new APIError('Invalid user id.', 400, null, true)
  }
  return numId
}

export const Users: CollectionConfig = {
  slug: 'users',
  disableDuplicate: true,
  admin: {
    useAsTitle: 'email',
    defaultColumns: ['email', 'name', 'role'],
  },
  auth: {
    cookies: {
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
    },
    removeTokenFromResponses: true,
  },
  access: {
    // Signing in to the panel: every known role. Each collection then limits what the role can do.
    admin: ({ req: { user } }) => roleOf(user) !== undefined,
    create: adminOnly,
    read: selfOrAdmin,
    update: selfOrAdmin,
    delete: adminOnly,
    // Unlocking resets the failed-login counter. Payload's default lets any signed-in user do it,
    // so an editor could unlock an admin after every few guesses and never hit the lockout.
    unlock: adminOnly,
  },
  hooks: {
    beforeOperation: [
      ({ args, operation }) => {
        if ((operation === 'update' || operation === 'delete') && (args as { id?: unknown }).id == null) {
          throw new APIError('Bulk updates and deletes on users are not allowed.', 400, null, true)
        }
        return args
      },
    ],
    beforeValidate: [
      ({ data }) => {
        if (data?.password !== undefined && data.password !== null && data.password !== '') {
          if (typeof data.password !== 'string' || data.password.length < 12) {
            throw new APIError('Use a password of at least 12 characters.', 400, null, true)
          }
        }
        // Reject malformed email before beforeChange acquires write_locks (Payload Local API
        // throws field validation errors without invoking afterError/afterOperation).
        if (data?.email !== undefined && data.email !== null) {
          if (typeof data.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim())) {
            throw new APIError('Please enter a valid email address.', 400, null, true)
          }
        }
        return data
      },
    ],
    beforeChange: [
      async ({ data, operation, originalDoc, req }) => {
        // Canonical lock order: always acquire sentinel lock ('users', 0) before ('users', id).
        // The very first user is always an admin, whatever the first-run form sends.
        if (operation === 'create') {
          await fenceWrite(req.payload, req.context, 'users', 0)
          if ((await req.payload.count({ collection: 'users', req })).totalDocs === 0) {
            return { ...data, role: 'admin' }
          }
        }
        if (operation === 'update' && typeof data.password === 'string' && data.password.length > 0) {
          if (
            req.user?.id != null &&
            originalDoc?.id != null &&
            String(req.user.id) === String(originalDoc.id) &&
            req.context[PASSWORD_PROVEN_CONTEXT] !== true
          ) {
            throw new APIError('Please verify your current password before changing it.', 403, null, true)
          }
          req.context[PASSWORD_CHANGED_CONTEXT] = true
        }
        // Never leave the panel without an admin: serialize demotions under sentinel lock ('users', 0).
        if (operation === 'update' && originalDoc?.role === 'admin' && data.role !== undefined && data.role !== 'admin') {
          await fenceWrite(req.payload, req.context, 'users', 0)
          if ((await countAdmins(req)) <= 1) {
            throw new APIError('The last admin cannot lose the admin role.', 400, null, true)
          }
        }
        return data
      },
      // Last, after sentinel ('users', 0) if needed: an account change waits for (or is fenced by)
      // the account's lock, so it cannot land between a studio action's account check and its write.
      async ({ data, operation, originalDoc, req }) => {
        if (operation === 'update' && originalDoc?.id != null) await fenceWrite(req.payload, req.context, 'users', parseUserId(originalDoc.id))
        return data
      },
    ],
    afterChange: [
      async ({ doc, req }) => {
        try {
          const passwordChanged = req.context[PASSWORD_CHANGED_CONTEXT] === true
          delete req.context[PASSWORD_CHANGED_CONTEXT]
          if (passwordChanged && doc?.id != null) {
            const drizzle = (req.payload.db as unknown as { drizzle: { run: (query: unknown) => Promise<unknown> } }).drizzle
            const userId = parseUserId(doc.id)
            const reqUser = req.user as { collection?: string; id?: number | string; _sid?: string } | null | undefined
            const currentSid =
              reqUser?.collection === 'users' &&
              reqUser.id != null &&
              String(reqUser.id) === String(doc.id) &&
              typeof reqUser._sid === 'string' &&
              reqUser._sid
                ? reqUser._sid
                : undefined
            if (currentSid) {
              await drizzle.run(sql`DELETE FROM \`users_sessions\` WHERE \`_parent_id\` = ${userId} AND \`id\` != ${currentSid}`)
            } else {
              await drizzle.run(sql`DELETE FROM \`users_sessions\` WHERE \`_parent_id\` = ${userId}`)
            }
          }
        } finally {
          await releaseFenced(req.payload, req.context, 'users')
        }
        return doc
      },
    ],
    beforeDelete: [
      async ({ id, req }) => {
        const doc = await req.payload.findByID({ collection: 'users', id, depth: 0, req })
        if (doc?.role === 'admin') {
          await fenceWrite(req.payload, req.context, 'users', 0)
          if ((await countAdmins(req)) <= 1) throw new APIError('The last admin cannot be deleted.', 400, null, true)
        }
      },
      async ({ id, req }) => {
        await fenceWrite(req.payload, req.context, 'users', parseUserId(id))
      },
    ],
    afterDelete: [
      async ({ req }) => {
        await releaseFenced(req.payload, req.context, 'users')
      },
    ],
    // A REST write that failed after its hook took a lock: release it now rather than at expiry.
    afterError: [
      async ({ req }) => {
        delete req.context[PASSWORD_CHANGED_CONTEXT]
        await releaseFenced(req.payload, req.context, 'users')
      },
    ],
    // A bulk update or delete reports per-record failures (such as a validation error after the
    // hook took a lock) in its result without running afterChange or afterError: release them here.
    afterOperation: [
      async ({ operation, req, result }) => {
        // Work around Payload 3.96.0 bug: registerFirstUserOperation calls payload.login(), which
        // deletes result.token when removeTokenFromResponses is true, causing the built-in handler
        // to emit an empty Set-Cookie. Capture the token on the login hook for our /first-register handler.
        if (operation === 'login' && req.context?.__captureFirstRegisterToken === true && result && typeof result === 'object' && typeof (result as { token?: unknown }).token === 'string') {
          req.context.__capturedLoginToken = (result as { token: string }).token
        }
        delete req.context[PASSWORD_CHANGED_CONTEXT]
        await releaseFenced(req.payload, req.context, 'users')
        return result
      },
    ],
  },
  endpoints: [
    {
      path: '/first-register',
      method: 'post',
      handler: async (req) => {
        // Unlocked fast path: avoid acquiring ('users', 0) or parsing unauthenticated bodies once initialized.
        if ((await req.payload.count({ collection: 'users', req })).totalDocs > 0) {
          return Response.json(
            { errors: [{ message: 'First user has already been registered.' }] },
            { headers: headersWithCors({ headers: new Headers(), req }), status: 403 },
          )
        }
        await addDataAndFileToRequest(req)
        const collection = req.payload.collections.users
        const data = (req.data ?? {}) as Record<string, unknown>
        const email = typeof data.email === 'string' ? data.email : ''
        const password = typeof data.password === 'string' ? data.password : ''
        const lockCtx = { ...(req.context ?? {}) }
        await lockRecord(req.payload, lockCtx, 'users', 0)
        try {
          req.context = { ...lockCtx, __captureFirstRegisterToken: true }
          const result = await registerFirstUserOperation({
            collection,
            data: { ...data, email, password },
            req,
          })
          const token = result.token ?? (typeof req.context.__capturedLoginToken === 'string' ? req.context.__capturedLoginToken : undefined)
          delete req.context.__captureFirstRegisterToken
          delete req.context.__capturedLoginToken
          const authConfig = collection.config.auth
          const cookieName = `${req.payload.config.cookiePrefix}-token`
          const parts = [`${cookieName}=${token ?? ''}`]
          if (result.exp) parts.push(`Expires=${new Date(result.exp * 1000).toUTCString()}`)
          parts.push('Path=/')
          if (authConfig.cookies?.secure) parts.push('Secure')
          parts.push('HttpOnly')
          if (authConfig.cookies?.sameSite) parts.push(`SameSite=${authConfig.cookies.sameSite}`)
          return Response.json(
            {
              exp: result.exp,
              message: req.t('authentication:successfullyRegisteredFirstUser'),
              user: result.user,
            },
            {
              headers: headersWithCors({
                headers: new Headers({ 'Set-Cookie': parts.join('; ') }),
                req,
              }),
              status: 200,
            },
          )
        } finally {
          await unlockRecord(req.payload, lockCtx, 'users', 0)
        }
      },
    },
  ],
  fields: [
    { name: 'email', type: 'email', required: true, access: { update: adminField } },
    { name: 'name', type: 'text' },
    {
      name: 'role',
      type: 'select',
      required: true,
      // Admins add later users; the first user is made an admin by the hook above.
      defaultValue: 'editor',
      options: [...ROLES],
      // Only an admin sets or changes a role; a user can never change their own.
      access: { create: adminField, update: adminField },
      admin: {
        // Hidden on the first-run screen (no one is signed in yet): the first user is always an admin.
        condition: (_data, _siblingData, { user }) => Boolean(user),
        description: 'admin: users, catalog, unpublish, export. editor: writes drafts and sends them for review. reviewer: publishes or sends back questions in review.',
      },
    },
  ],
  versions: false,
}
