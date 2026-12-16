/**
 * Sends a saved exam setting to the app Worker (PUT /api/admin/kru-settings), which serves the
 * official dates and full-set times to learners. Uses the same address and token as the reports
 * feed (REPORTS_FEED_URL ends in /admin/reports; REPORTS_READ_TOKEN is the shared bearer).
 */
export type PushResult = { state: 'off' } | { state: 'sent' } | { state: 'error'; message: string }

export async function pushSetting(env: Record<string, string | undefined>, key: string, value: unknown, fetcher: typeof fetch = fetch): Promise<PushResult> {
  const feed = env.REPORTS_FEED_URL?.trim()
  const token = env.REPORTS_READ_TOKEN?.trim()
  if (!feed || !token) return { state: 'off' }
  try {
    const res = await fetcher(feed.replace(/\/admin\/reports\/?$/, '/admin/kru-settings'), {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ key, value }),
    })
    return res.ok ? { state: 'sent' } : { state: 'error', message: `The app answered ${res.status}.` }
  } catch {
    return { state: 'error', message: 'The app could not be reached.' }
  }
}
