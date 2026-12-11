/**
 * Roles of the question admin (see ADMIN.md, "Roles"):
 * - editor: writes questions, edits drafts, sends drafts for review;
 * - reviewer: approves (publishes) questions in review or sends them back to draft;
 * - admin: everything, including users, the catalog collections, unpublishing and the export.
 * A user without one of these roles cannot sign in to the panel or reach any collection.
 */
import type { Access, FieldAccess, PayloadRequest } from 'payload'

export const ROLES = ['admin', 'editor', 'reviewer'] as const
export type Role = (typeof ROLES)[number]

type MaybeUser = PayloadRequest['user'] | { id?: number | string; role?: unknown } | null | undefined

export function roleOf(user: MaybeUser): Role | undefined {
  const role = (user as { role?: unknown } | null | undefined)?.role
  return (ROLES as readonly unknown[]).includes(role) ? (role as Role) : undefined
}

export const hasRole = (user: MaybeUser, ...roles: Role[]) => {
  const role = roleOf(user)
  return role !== undefined && roles.includes(role)
}

/** Any signed-in user with a known role. */
export const anyRole: Access = ({ req: { user } }) => roleOf(user) !== undefined
export const adminOnly: Access = ({ req: { user } }) => hasRole(user, 'admin')
export const adminField: FieldAccess = ({ req: { user } }) => hasRole(user, 'admin')
