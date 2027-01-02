import type { Env } from '../env';

/**
 * Returns a D1 Sessions API handle when `D1_READ_REPLICATION === 'on'` and `env.DB.withSession` is
 * available, otherwise falls back directly to `env.DB`.
 */
export function d1Read(
  env: Pick<Env, 'DB' | 'D1_READ_REPLICATION'>,
  constraint: D1SessionConstraint = 'first-unconstrained',
): D1Database | D1DatabaseSession {
  if (env.D1_READ_REPLICATION === 'on' && typeof env.DB.withSession === 'function') {
    return env.DB.withSession(constraint);
  }
  return env.DB;
}
