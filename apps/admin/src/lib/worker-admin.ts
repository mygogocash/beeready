/**
 * Client for the app Worker's other admin routes (`/api/admin/<path>`), with the same token and the
 * same strict base URL as the PromptPay queue (see promptpay-queue.ts).
 */
import { resolvePromptPayBaseUrl } from './promptpay-queue'

export type AdminTokenScope = 'read' | 'slips' | 'learners' | 'settings'

export type WorkerFetcherBinding = { fetch: typeof fetch }

type WorkerEnvFields = {
  APP_WORKER?: WorkerFetcherBinding
  SETTINGS_PUSH_URL?: string
  REPORTS_FEED_URL?: string
  SETTINGS_WRITE_TOKEN?: string
  REPORTS_READ_TOKEN?: string
  ADMIN_READ_TOKEN?: string
  ADMIN_SLIPS_TOKEN?: string
  ADMIN_LEARNER_MUTATE_TOKEN?: string
}

export type WorkerEnvLike = Record<string, string | undefined> | WorkerEnvFields

export type WorkerAdminResult<T> = { state: 'off' } | { state: 'error'; message: string } | { state: 'ok'; data: T }

export function envString(env: WorkerEnvLike, key: Exclude<keyof WorkerEnvFields, 'APP_WORKER'>): string | undefined {
  const raw = (env as Record<string, unknown>)[key]
  if (typeof raw !== 'string') return undefined
  return raw.trim() || undefined
}

/** Routes through the APP_WORKER service binding when present (bound to `this`), else HTTPS fallback. */
export function resolveWorkerFetcher(env: WorkerEnvLike, fallback: typeof fetch = fetch): typeof fetch {
  const binding = (env as { APP_WORKER?: unknown }).APP_WORKER
  if (binding && typeof binding === 'object' && 'fetch' in binding && typeof (binding as { fetch?: unknown }).fetch === 'function') {
    const target = binding as WorkerFetcherBinding
    return (input, init) => target.fetch(input, init)
  }
  return fallback
}

/** Merges `process.env` with Cloudflare runtime bindings (e.g. `APP_WORKER`) when available. */
export async function getAdminWorkerEnv(): Promise<WorkerEnvLike> {
  const base: Record<string, unknown> = { ...(process.env as Record<string, unknown>) }
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare')
    const ctx = await getCloudflareContext({ async: true })
    const cfEnv = ctx?.env as unknown as Record<string, unknown> | undefined
    if (cfEnv) {
      const binding = cfEnv.APP_WORKER
      if (binding && typeof binding === 'object' && 'fetch' in binding && typeof (binding as { fetch?: unknown }).fetch === 'function') {
        base.APP_WORKER = binding
      }
      for (const [k, v] of Object.entries(cfEnv)) {
        if (k !== 'APP_WORKER' && base[k] === undefined && typeof v === 'string') {
          base[k] = v
        }
      }
    }
  } catch {
    // Local dev, build, or Vitest outside Cloudflare runtime: continue with process.env.
  }
  return base as WorkerEnvFields
}

export function resolveScopedToken(env: WorkerEnvLike, scope: AdminTokenScope): string | undefined {
  const legacy = envString(env, 'SETTINGS_WRITE_TOKEN')
  if (scope === 'read') return envString(env, 'ADMIN_READ_TOKEN') ?? legacy
  if (scope === 'slips') return envString(env, 'ADMIN_SLIPS_TOKEN') ?? legacy
  if (scope === 'learners') return envString(env, 'ADMIN_LEARNER_MUTATE_TOKEN') ?? legacy
  return legacy
}

/** Strips ASCII control characters (including CR/LF) and caps at 120 chars for safe header forwarding. */
export function sanitizeAdminOperator(operator: string | undefined): string | undefined {
  if (typeof operator !== 'string') return undefined
  const cleaned = operator.replace(/[\x00-\x1f\x7f]+/g, '').trim().slice(0, 120)
  return cleaned || undefined
}

export function inferAdminScope(path: string, method: 'GET' | 'POST' | 'DELETE' | 'PUT'): AdminTokenScope {
  const route = path.split('?', 1)[0]!.replace(/^\/+/, '')
  if (
    route === 'slips' ||
    route.startsWith('slips/') ||
    route === 'pass-slips' ||
    route.startsWith('pass-slips/') ||
    route === 'promptpay' ||
    route.startsWith('promptpay/')
  ) {
    return 'slips'
  }
  if ((route === 'learners' || route.startsWith('learners/')) && method !== 'GET') {
    return 'learners'
  }
  if (route === 'kru-settings') return 'settings'
  return 'read'
}

export function workerAdminUrl(env: WorkerEnvLike, path: string): string | null {
  const base = resolvePromptPayBaseUrl(env)
  if (!base) return null
  if (path.includes('#')) return null
  const baseUrl = new URL(base)
  const url = new URL(base)
  const [route = '', query = ''] = path.split('?', 2)
  const segments = route.replace(/^\/+/, '').split('/')
  if (segments.some((s) => s === '..' || s === '.' || /%2e/i.test(s) || s.includes('\\'))) return null
  url.pathname = url.pathname.replace(/\/promptpay$/, '/' + segments.join('/'))
  url.search = query
  url.hash = ''
  if (url.origin !== baseUrl.origin || url.username || url.password) return null
  return url.toString()
}

export async function workerAdmin<T>(
  env: WorkerEnvLike,
  path: string,
  isValid: (body: unknown) => body is T,
  init: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; timeoutMs?: number; scope?: AdminTokenScope; operator?: string } = {},
  fetcher: typeof fetch = fetch,
): Promise<WorkerAdminResult<T>> {
  const method = init.method ?? 'GET'
  const scope = init.scope ?? inferAdminScope(path, method)
  const token = resolveScopedToken(env, scope)
  if (!token || !(envString(env, 'SETTINGS_PUSH_URL') || envString(env, 'REPORTS_FEED_URL'))) return { state: 'off' }
  const url = workerAdminUrl(env, path)
  if (!url) return { state: 'error', message: 'ที่อยู่ของแอปไม่ถูกต้อง' }
  const op = sanitizeAdminOperator(init.operator)
  const dispatch = resolveWorkerFetcher(env, fetcher)
  try {
    const res = await dispatch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(op ? { 'X-Admin-Operator': op } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(init.timeoutMs ?? (method === 'GET' ? 5_000 : 15_000)),
    })
    if (!res.ok) return { state: 'error', message: `แอปตอบกลับ ${res.status}` }
    const body: unknown = await res.json()
    if (!isValid(body)) return { state: 'error', message: 'แอปส่งข้อมูลที่ไม่คาดไว้' }
    return { state: 'ok', data: body }
  } catch {
    return { state: 'error', message: 'ติดต่อแอปไม่ได้' }
  }
}

export type AdminOverview = {
  users: { total: number; today: number; month: number; trial: number; paid: number; expired: number }
  revenue: { month: number; orders: number; byPlan: { plan: string; orders: number; amount: number }[] }
  slipsWaiting: number
  freeToday: number
  trialDays: number
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function isAdminOverview(b: unknown): b is AdminOverview {
  if (!b || typeof b !== 'object') return false
  const o = b as Record<string, unknown>
  const u = o.users as Record<string, unknown> | undefined
  const r = o.revenue as Record<string, unknown> | undefined
  return (
    !!u &&
    ['total', 'today', 'month', 'trial', 'paid', 'expired'].every((k) => isNum(u[k])) &&
    !!r &&
    isNum(r.month) &&
    isNum(r.orders) &&
    Array.isArray(r.byPlan) &&
    r.byPlan.every((p) => p && typeof p === 'object' && typeof (p as { plan?: unknown }).plan === 'string' && isNum((p as { orders?: unknown }).orders) && isNum((p as { amount?: unknown }).amount)) &&
    isNum(o.slipsWaiting) &&
    isNum(o.freeToday) &&
    isNum(o.trialDays)
  )
}
