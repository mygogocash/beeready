import type { Where } from 'payload'

/**
 * A staff row's account, matched by id, email AND creation time. A stale row (its account removed
 * and the id given to a new account, even one with the same email) matches nothing, so a role
 * change, removal or password change never reaches a different account. Payload stores account
 * emails in lower case; `createdAt` never changes for an account.
 */
export const sameAccount = (id: number, email: string, createdAt: string): Where => ({
  and: [{ id: { equals: id } }, { email: { equals: email.trim().toLowerCase() } }, { createdAt: { equals: createdAt } }],
})
