import type { Where } from 'payload'

/**
 * A staff row's account, matched by id AND email: a stale row (its account removed and the id given
 * to a new account) matches nothing, so a role change or removal never reaches a different person.
 * Payload stores account emails in lower case.
 */
export const sameAccount = (id: number, email: string): Where => ({
  and: [{ id: { equals: id } }, { email: { equals: email.trim().toLowerCase() } }],
})
