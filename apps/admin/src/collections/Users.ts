import { APIError, type Access, type CollectionConfig, type PayloadRequest } from 'payload'

import { ROLES, adminField, adminOnly, hasRole, roleOf } from '../access'

/** Admins: every user. Editors and reviewers: only themselves. */
const selfOrAdmin: Access = ({ req: { user } }) => {
  if (hasRole(user, 'admin')) return true
  if (!user || !roleOf(user)) return false
  return { id: { equals: user.id } }
}

const countAdmins = async (req: PayloadRequest) =>
  (await req.payload.count({ collection: 'users', where: { role: { equals: 'admin' } }, req })).totalDocs

export const Users: CollectionConfig = {
  slug: 'users',
  admin: {
    useAsTitle: 'email',
    defaultColumns: ['email', 'name', 'role'],
  },
  auth: true,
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
    beforeChange: [
      async ({ data, operation, originalDoc, req }) => {
        // The very first user is always an admin, whatever the first-run form sends.
        if (operation === 'create' && (await req.payload.count({ collection: 'users', req })).totalDocs === 0) {
          return { ...data, role: 'admin' }
        }
        // Never leave the panel without an admin.
        if (operation === 'update' && originalDoc?.role === 'admin' && data.role !== undefined && data.role !== 'admin' && (await countAdmins(req)) <= 1) {
          throw new APIError('The last admin cannot lose the admin role.', 400, null, true)
        }
        return data
      },
    ],
    beforeDelete: [
      async ({ id, req }) => {
        const doc = await req.payload.findByID({ collection: 'users', id, depth: 0, req })
        if (doc?.role === 'admin' && (await countAdmins(req)) <= 1) throw new APIError('The last admin cannot be deleted.', 400, null, true)
      },
    ],
  },
  fields: [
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
