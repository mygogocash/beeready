/**
 * Sends a saved exam setting to the app Worker (PUT /api/admin/kru-settings), which serves the
 * official dates, full-set times, pricing, promo, sign-in limit, and learning settings to learners.
 * Uses dedicated SETTINGS_WRITE_TOKEN and SETTINGS_PUSH_URL (falling back to replacing exact
 * `/admin/reports` pathname on REPORTS_FEED_URL only when SETTINGS_PUSH_URL is unset).
 */
export type PushResult = { state: 'off' } | { state: 'sent' } | { state: 'error'; message: string }

function resolveSettingsUrl(env: Record<string, string | undefined>): string | null {
  const explicit = env.SETTINGS_PUSH_URL?.trim()
  let candidate: URL
  if (explicit) {
    try {
      candidate = new URL(explicit)
    } catch {
      return null
    }
  } else {
    const feed = env.REPORTS_FEED_URL?.trim()
    if (!feed) return null
    try {
      const parsed = new URL(feed)
      if (parsed.protocol !== 'https:') return null
      if (!/\/admin\/reports\/?$/.test(parsed.pathname)) return null
      parsed.pathname = parsed.pathname.replace(/\/admin\/reports\/?$/, '/admin/kru-settings')
      parsed.search = ''
      parsed.hash = ''
      candidate = parsed
    } catch {
      return null
    }
  }
  if (candidate.protocol !== 'https:') return null
  if (candidate.pathname !== '/api/admin/kru-settings' && candidate.pathname !== '/admin/kru-settings') return null
  return candidate.toString()
}

export async function pushSetting(env: Record<string, string | undefined>, key: string, value: unknown, fetcher: typeof fetch = fetch): Promise<PushResult> {
  const token = env.SETTINGS_WRITE_TOKEN?.trim()
  const hasUrlInput = Boolean(env.SETTINGS_PUSH_URL?.trim() || env.REPORTS_FEED_URL?.trim())
  if (!hasUrlInput || !token) return { state: 'off' }
  const url = resolveSettingsUrl(env)
  if (!url) return { state: 'error', message: 'The settings push URL is invalid (must be HTTPS ending in /admin/kru-settings).' }
  try {
    const res = await fetcher(url, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ key, value }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5_000),
    })
    return res.ok ? { state: 'sent' } : { state: 'error', message: `The app answered ${res.status}.` }
  } catch {
    return { state: 'error', message: 'The app could not be reached.' }
  }
}
