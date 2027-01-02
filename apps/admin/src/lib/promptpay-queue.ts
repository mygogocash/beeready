/**
 * Manual PromptPay slip review queue client for the app Worker's `/api/admin/promptpay*` routes.
 * Reuses `SETTINGS_WRITE_TOKEN` and derives the strict HTTPS base URL from `SETTINGS_PUSH_URL`
 * (or `REPORTS_FEED_URL` by exact pathname replacement, matching `settings-push.ts`).
 */
import { SLIP_MAX_BYTES } from '@beeready/shared'

import { isAllowedWorkerUrl } from './settings-push'
import { readBoundedSlipImage } from './slip-bytes'
import { envString, resolveScopedToken, resolveWorkerFetcher, sanitizeAdminOperator, type WorkerEnvLike } from './worker-admin'

export const ORDER_ID_RE = /^pp_[0-9a-f]{32}$/

/** The only two real failures (L, 2026-12-21); the Worker still accepts the older reasons. */
export const REJECT_REASONS = ['not_slip', 'incomplete'] as const
export type RejectReason = (typeof REJECT_REASONS)[number]
export type DecideAction = 'approve' | 'reject'

export type PromptPayReviewOrder = {
  id: string
  userId: string
  email: string | null
  plan: string
  amountThb: number
  slipAmount: number | null
  reason: string | null
  hasSlip: boolean
  createdAt: number
  checkedAt: number | null
}

export type PromptPayListResult =
  | { state: 'off' }
  | { state: 'error'; message: string }
  | { state: 'ok'; orders: PromptPayReviewOrder[] }

export type PromptPaySlipResult =
  | { state: 'off' }
  | { state: 'error'; status: number; message: string }
  | { state: 'ok'; bytes: ArrayBuffer; contentType: string }

export type PromptPayDecideResult =
  | { state: 'off' }
  | { state: 'error'; message: string }
  | { state: 'ok'; status: 'paid' | 'rejected'; reason?: string }

const ALLOWED_SLIP_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic'])

export const isValidOrderId = (id: string): boolean => ORDER_ID_RE.test(id)

export const isRejectReason = (value: string): value is RejectReason =>
  (REJECT_REASONS as readonly string[]).includes(value)

export function resolvePromptPayBaseUrl(env: WorkerEnvLike): string | null {
  const explicit = envString(env, 'SETTINGS_PUSH_URL')
  let candidate: URL
  if (explicit) {
    try {
      const parsed = new URL(explicit)
      if (!isAllowedWorkerUrl(parsed, env)) return null
      if (parsed.pathname !== '/api/admin/kru-settings' && parsed.pathname !== '/admin/kru-settings') return null
      parsed.pathname = parsed.pathname.replace(/\/admin\/kru-settings$/, '/admin/promptpay')
      parsed.search = ''
      parsed.hash = ''
      candidate = parsed
    } catch {
      return null
    }
  } else {
    const feed = envString(env, 'REPORTS_FEED_URL')
    if (!feed) return null
    try {
      const parsed = new URL(feed)
      if (!isAllowedWorkerUrl(parsed, env)) return null
      if (!/\/admin\/reports\/?$/.test(parsed.pathname)) return null
      parsed.pathname = parsed.pathname.replace(/\/admin\/reports\/?$/, '/admin/promptpay')
      parsed.search = ''
      parsed.hash = ''
      candidate = parsed
    } catch {
      return null
    }
  }
  if (!isAllowedWorkerUrl(candidate, env)) return null
  if (candidate.pathname !== '/api/admin/promptpay' && candidate.pathname !== '/admin/promptpay') return null
  return candidate.toString()
}

type Config =
  | { state: 'off' }
  | { state: 'invalid' }
  | { state: 'ok'; baseUrl: string; token: string }

function resolveConfig(env: WorkerEnvLike): Config {
  const token = resolveScopedToken(env, 'slips')
  const hasUrlInput = Boolean(envString(env, 'SETTINGS_PUSH_URL') || envString(env, 'REPORTS_FEED_URL'))
  if (!hasUrlInput || !token) return { state: 'off' }
  const baseUrl = resolvePromptPayBaseUrl(env)
  if (!baseUrl) return { state: 'invalid' }
  return { state: 'ok', baseUrl, token }
}

const INVALID_URL_MESSAGE = 'The PromptPay queue URL is invalid (must be HTTPS ending in /admin/kru-settings or /admin/reports).'

function isReviewOrder(value: unknown): value is PromptPayReviewOrder {
  if (!value || typeof value !== 'object') return false
  const o = value as Record<string, unknown>
  return (
    typeof o.id === 'string' &&
    isValidOrderId(o.id) &&
    typeof o.userId === 'string' &&
    (typeof o.email === 'string' || o.email === null || o.email === undefined) &&
    typeof o.plan === 'string' &&
    typeof o.amountThb === 'number' &&
    Number.isFinite(o.amountThb) &&
    (typeof o.slipAmount === 'number' || o.slipAmount === null || o.slipAmount === undefined) &&
    (typeof o.reason === 'string' || o.reason === null || o.reason === undefined) &&
    typeof o.hasSlip === 'boolean' &&
    typeof o.createdAt === 'number' &&
    Number.isFinite(o.createdAt) &&
    (typeof o.checkedAt === 'number' || o.checkedAt === null || o.checkedAt === undefined)
  )
}

export async function listPromptPayReviews(
  env: WorkerEnvLike,
  fetcher: typeof fetch = fetch,
  operator?: string,
): Promise<PromptPayListResult> {
  const cfg = resolveConfig(env)
  if (cfg.state === 'off') return { state: 'off' }
  if (cfg.state === 'invalid') return { state: 'error', message: INVALID_URL_MESSAGE }
  const op = sanitizeAdminOperator(operator)
  const dispatch = resolveWorkerFetcher(env, fetcher)
  try {
    const res = await dispatch(cfg.baseUrl, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${cfg.token}`,
        ...(op ? { 'X-Admin-Operator': op } : {}),
      },
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(5_000),
    })
    if (!res.ok) return { state: 'error', message: `The app answered ${res.status}.` }
    const body = (await res.json()) as { orders?: unknown }
    if (!body || !Array.isArray(body.orders) || !body.orders.every(isReviewOrder)) {
      return { state: 'error', message: 'The app sent an unexpected answer.' }
    }
    return {
      state: 'ok',
      orders: body.orders.map((o) => ({
        id: o.id,
        userId: o.userId,
        email: o.email ?? null,
        plan: o.plan,
        amountThb: o.amountThb,
        slipAmount: o.slipAmount ?? null,
        reason: o.reason ?? null,
        hasSlip: o.hasSlip,
        createdAt: o.createdAt,
        checkedAt: o.checkedAt ?? null,
      })),
    }
  } catch {
    return { state: 'error', message: 'The app could not be reached.' }
  }
}

export async function fetchPromptPaySlip(
  env: WorkerEnvLike,
  id: string,
  fetcher: typeof fetch = fetch,
  operator?: string,
): Promise<PromptPaySlipResult> {
  if (!isValidOrderId(id)) return { state: 'error', status: 400, message: 'Invalid order ID.' }
  const cfg = resolveConfig(env)
  if (cfg.state === 'off') return { state: 'off' }
  if (cfg.state === 'invalid') return { state: 'error', status: 500, message: INVALID_URL_MESSAGE }
  const op = sanitizeAdminOperator(operator)
  const dispatch = resolveWorkerFetcher(env, fetcher)
  try {
    const res = await dispatch(`${cfg.baseUrl}/${id}/slip`, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${cfg.token}`,
        ...(op ? { 'X-Admin-Operator': op } : {}),
      },
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return { state: 'error', status: res.status, message: `The app answered ${res.status}.` }
    const rawType = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
    if (!ALLOWED_SLIP_TYPES.has(rawType) && rawType !== 'image/heif') {
      await res.body?.cancel().catch(() => {})
      return { state: 'error', status: 502, message: 'The app sent an unexpected image type.' }
    }
    const read = await readBoundedSlipImage(res, SLIP_MAX_BYTES, ALLOWED_SLIP_TYPES)
    if (read.ok === false) {
      if (read.reason === 'too_large') {
        return { state: 'error', status: 413, message: 'The slip image exceeds the maximum allowed size.' }
      }
      return { state: 'error', status: 502, message: 'The app sent an unexpected image type.' }
    }
    return { state: 'ok', bytes: read.bytes, contentType: read.contentType }
  } catch {
    return { state: 'error', status: 502, message: 'The app could not be reached.' }
  }
}

export async function decidePromptPayReview(
  env: WorkerEnvLike,
  id: string,
  decision: { action: DecideAction; reason?: RejectReason },
  fetcher: typeof fetch = fetch,
  author?: string,
  operator?: string,
): Promise<PromptPayDecideResult> {
  if (!isValidOrderId(id)) return { state: 'error', message: 'Invalid order ID.' }
  if (decision.action !== 'approve' && decision.action !== 'reject') {
    return { state: 'error', message: 'Unknown decision action.' }
  }
  if (decision.action === 'reject' && (!decision.reason || !isRejectReason(decision.reason))) {
    return { state: 'error', message: 'Unknown rejection reason.' }
  }
  if (decision.reason !== undefined && !isRejectReason(decision.reason)) {
    return { state: 'error', message: 'Unknown rejection reason.' }
  }
  const cfg = resolveConfig(env)
  if (cfg.state === 'off') return { state: 'off' }
  if (cfg.state === 'invalid') return { state: 'error', message: INVALID_URL_MESSAGE }
  const payload = {
    ...(decision.action === 'approve'
      ? { action: 'approve' as const }
      : { action: 'reject' as const, reason: decision.reason! }),
    ...(author ? { author } : {}),
  }
  const op = sanitizeAdminOperator(operator)
  const dispatch = resolveWorkerFetcher(env, fetcher)
  try {
    const res = await dispatch(`${cfg.baseUrl}/${id}/decide`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${cfg.token}`,
        'content-type': 'application/json',
        ...(op ? { 'X-Admin-Operator': op } : {}),
      },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      if (res.status === 409) {
        const err = (await res.json().catch((): null => null)) as { error?: unknown } | null
        if (err?.error === 'duplicate_slip') {
          return { state: 'error', message: 'This slip was already used on another order (duplicate).' }
        }
        if (err?.error === 'not_in_review') {
          return { state: 'error', message: 'This order is no longer waiting for review. Reload the page.' }
        }
      }
      return { state: 'error', message: `The app answered ${res.status}.` }
    }
    const body = (await res.json()) as { ok?: unknown; status?: unknown; reason?: unknown }
    if (!body || body.ok !== true || (body.status !== 'paid' && body.status !== 'rejected')) {
      return { state: 'error', message: 'The app sent an unexpected answer.' }
    }
    return typeof body.reason === 'string'
      ? { state: 'ok', status: body.status, reason: body.reason }
      : { state: 'ok', status: body.status }
  } catch {
    return { state: 'error', message: 'The app could not be reached.' }
  }
}
