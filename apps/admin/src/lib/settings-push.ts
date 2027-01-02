/**
 * Sends a saved exam setting to the app Worker (PUT /api/admin/kru-settings), which serves the
 * official dates, full-set times, pricing, promo, sign-in limit, and learning settings to learners.
 * Uses dedicated SETTINGS_WRITE_TOKEN and SETTINGS_PUSH_URL (falling back to replacing exact
 * `/admin/reports` pathname on REPORTS_FEED_URL only when SETTINGS_PUSH_URL is unset).
 */
import { envString, resolveScopedToken, resolveWorkerFetcher, sanitizeAdminOperator, type WorkerEnvLike } from './worker-admin'

export type PushResult = { state: 'off' } | { state: 'sent' } | { state: 'error'; message: string }

const ALLOWED_WORKER_HOSTS = new Set(['beeready.ing', 'beeready-dev.myinternal.workers.dev'])

export function isAllowedWorkerUrl(candidate: URL, env: WorkerEnvLike): boolean {
  if (candidate.protocol !== 'https:') return false
  if (candidate.username || candidate.password) return false
  const isProd = process.env.NODE_ENV !== 'test' && process.env.NODE_ENV !== 'development'
  if (isProd) {
    if (!ALLOWED_WORKER_HOSTS.has(candidate.hostname)) return false
    const feed = envString(env, 'REPORTS_FEED_URL')
    if (feed) {
      try {
        const feedUrl = new URL(feed)
        if (feedUrl.protocol !== 'https:' || feedUrl.username || feedUrl.password) return false
        if (candidate.origin !== feedUrl.origin) return false
      } catch {
        return false
      }
    }
  }
  return true
}

function resolveSettingsUrl(env: WorkerEnvLike): string | null {
  const explicit = envString(env, 'SETTINGS_PUSH_URL')
  let candidate: URL
  if (explicit) {
    try {
      candidate = new URL(explicit)
    } catch {
      return null
    }
  } else {
    const feed = envString(env, 'REPORTS_FEED_URL')
    if (!feed) return null
    try {
      const parsed = new URL(feed)
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null
      if (!/\/admin\/reports\/?$/.test(parsed.pathname)) return null
      parsed.pathname = parsed.pathname.replace(/\/admin\/reports\/?$/, '/admin/kru-settings')
      candidate = parsed
    } catch {
      return null
    }
  }
  if (!isAllowedWorkerUrl(candidate, env)) return null
  if (candidate.pathname !== '/api/admin/kru-settings' && candidate.pathname !== '/admin/kru-settings') return null
  candidate.search = ''
  candidate.hash = ''
  return candidate.toString()
}

export async function pushSetting(
  env: WorkerEnvLike,
  key: string,
  value: unknown,
  fetcher: typeof fetch = fetch,
  operator?: string,
): Promise<PushResult> {
  const token = resolveScopedToken(env, 'settings')
  const hasUrlInput = Boolean(envString(env, 'SETTINGS_PUSH_URL') || envString(env, 'REPORTS_FEED_URL'))
  if (!hasUrlInput || !token) return { state: 'off' }
  const url = resolveSettingsUrl(env)
  if (!url) return { state: 'error', message: 'The settings push URL is invalid (must be HTTPS ending in /admin/kru-settings).' }
  const op = sanitizeAdminOperator(operator)
  const dispatch = resolveWorkerFetcher(env, fetcher)
  try {
    const res = await dispatch(url, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...(op ? { 'X-Admin-Operator': op } : {}),
      },
      body: JSON.stringify({ key, value }),
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    })
    return res.ok ? { state: 'sent' } : { state: 'error', message: `The app answered ${res.status}.` }
  } catch {
    return { state: 'error', message: 'The app could not be reached.' }
  }
}
