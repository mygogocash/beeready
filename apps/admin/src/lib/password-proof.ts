import crypto from 'node:crypto'

import { incrementLoginAttempts, type Payload } from 'payload'

/**
 * Checks a staff member's current password without signing in: unlike payload.login it creates no
 * session and writes nothing on success. A wrong password still counts towards the account's
 * lockout (as a failed sign-in does), and a locked account is refused.
 * Mirrors Payload's own local strategy (auth/strategies/local/authenticate + generatePasswordSaltHash).
 */
const PREFIXES: Record<string, number> = { 'pbkdf2-sha256-100k-v1:': 100_000, 'pbkdf2-sha256-v1:': 600_000 }

function hashParameters(hash: string) {
  for (const [prefix, iterations] of Object.entries(PREFIXES)) {
    if (hash.startsWith(prefix)) return { hex: hash.slice(prefix.length), iterations, keyLength: 32 }
  }
  return { hex: hash, iterations: 25_000, keyLength: 512 }
}

const pbkdf2 = (password: string, salt: string, iterations: number, keyLength: number) =>
  new Promise<Buffer>((resolve, reject) => crypto.pbkdf2(password, salt, iterations, keyLength, 'sha256', (err, key) => (err ? reject(err) : resolve(key))))

export async function passwordMatches(hash: unknown, salt: unknown, password: string) {
  if (typeof hash !== 'string' || typeof salt !== 'string' || !password) return false
  const { hex, iterations, keyLength } = hashParameters(hash)
  const stored = Buffer.from(hex, 'hex')
  const given = await pbkdf2(password, salt, iterations, keyLength)
  return given.length === stored.length && crypto.timingSafeEqual(given, stored)
}

export type ProofResult = 'ok' | 'wrong' | 'locked'

/** `id` is the account, already checked by the caller with its write lock held. */
export async function provePassword(payload: Payload, id: number, password: string): Promise<ProofResult> {
  const user = (await payload.findByID({ collection: 'users', id, depth: 0, showHiddenFields: true, overrideAccess: true })) as unknown as {
    hash?: unknown
    salt?: unknown
    lockUntil?: string | null
  }
  if (user.lockUntil && new Date(user.lockUntil).getTime() > Date.now()) return 'locked'
  if (await passwordMatches(user.hash, user.salt, password)) return 'ok'
  const collection = payload.collections.users.config
  await incrementLoginAttempts({ collection, payload, user: user as never })
  return 'wrong'
}
