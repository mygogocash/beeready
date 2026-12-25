/**
 * Client for the app Worker's other admin routes (`/api/admin/<path>`), with the same token and the
 * same strict base URL as the PromptPay queue (see promptpay-queue.ts).
 */
import { resolvePromptPayBaseUrl } from './promptpay-queue'

export type WorkerAdminResult<T> = { state: 'off' } | { state: 'error'; message: string } | { state: 'ok'; data: T }

export function workerAdminUrl(env: Record<string, string | undefined>, path: string): string | null {
  const base = resolvePromptPayBaseUrl(env)
  if (!base) return null
  const url = new URL(base)
  const [route = '', query = ''] = path.split('?', 2)
  const segments = route.replace(/^\/+/, '').split('/')
  if (segments.some((s) => s === '..' || s === '.' || /%2e/i.test(s) || s.includes('\\'))) return null
  url.pathname = url.pathname.replace(/\/promptpay$/, '/' + segments.join('/'))
  url.search = query
  return url.toString()
}

export async function workerAdmin<T>(
  env: Record<string, string | undefined>,
  path: string,
  isValid: (body: unknown) => body is T,
  init: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; timeoutMs?: number } = {},
  fetcher: typeof fetch = fetch,
): Promise<WorkerAdminResult<T>> {
  const token = env.SETTINGS_WRITE_TOKEN?.trim()
  if (!token || !(env.SETTINGS_PUSH_URL?.trim() || env.REPORTS_FEED_URL?.trim())) return { state: 'off' }
  const url = workerAdminUrl(env, path)
  if (!url) return { state: 'error', message: 'ที่อยู่ของแอปไม่ถูกต้อง' }
  try {
    const res = await fetcher(url, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${token}`, ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(init.timeoutMs ?? 5_000),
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
