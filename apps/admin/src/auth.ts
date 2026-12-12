import type { Config } from 'payload'

/**
 * Password hashing that Cloudflare Workers can run. Payload hashes passwords with PBKDF2 and
 * defaults to 600,000 iterations; the deployed Workers runtime refuses anything above 100,000
 * ("NotSupportedError: Pbkdf2 failed: iteration counts above 100000 are not supported"), so with the
 * default every password write failed before the user was stored — the first-user form showed
 * "Something went wrong." Local `wrangler dev` does not enforce the limit, which is why it only
 * showed up once deployed. Payload's supported values are 100000 and 600000; hashes made with the
 * other count are still verified and are rehashed on the next login.
 *
 * Shared by payload.config.ts and every test config, so tests hash the way production does.
 */
export const auth = { passwordHashIterations: 100_000 } as const satisfies NonNullable<Config['auth']>

/** The Workers limit, for tests that emulate the runtime's PBKDF2 check. */
export const WORKERS_MAX_PBKDF2_ITERATIONS = 100_000
