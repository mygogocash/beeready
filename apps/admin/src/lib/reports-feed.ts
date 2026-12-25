/**
 * Learner question reports, read from the app Worker's feed (GET /api/admin/reports, bearer token,
 * no user IDs). Configured by REPORTS_FEED_URL (the full feed URL, a plain var) and REPORTS_READ_TOKEN
 * (a Worker secret); with either missing the inbox shows how to turn it on.
 */
export type FeedReport = { id: string; questionId: string; reason: string; note: string | null; createdAt: number }

export type QuestionReports = { questionId: string; count: number; latest: number; reasons: Record<string, number>; notes: { note: string; reason: string; createdAt: number }[] }

export type FeedResult = { state: 'off' } | { state: 'error'; message: string } | { state: 'ok'; reports: FeedReport[] }

export async function fetchReports(env: Record<string, string | undefined>, fetcher: typeof fetch = fetch): Promise<FeedResult> {
  const url = env.REPORTS_FEED_URL?.trim()
  const token = env.REPORTS_READ_TOKEN?.trim()
  if (!url || !token) return { state: 'off' }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { state: 'error', message: 'The reports feed URL is invalid.' }
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    (parsed.pathname !== '/api/admin/reports' &&
      parsed.pathname !== '/admin/reports' &&
      parsed.pathname !== '/api/admin/reports/' &&
      parsed.pathname !== '/admin/reports/')
  ) {
    return { state: 'error', message: 'The reports feed URL is invalid.' }
  }
  try {
    const res = await fetcher(parsed.toString(), {
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(5_000),
    })
    if (!res.ok) return { state: 'error', message: `The app answered ${res.status}.` }
    const body = (await res.json()) as { reports?: FeedReport[] }
    if (!Array.isArray(body.reports)) return { state: 'error', message: 'The app sent an unexpected answer.' }
    return { state: 'ok', reports: body.reports }
  } catch {
    return { state: 'error', message: 'The app could not be reached.' }
  }
}

/** Reports grouped by question: most reported first, then most recent. */
export function groupReports(reports: FeedReport[]): QuestionReports[] {
  const by = new Map<string, QuestionReports>()
  for (const r of reports) {
    const g = by.get(r.questionId) ?? { questionId: r.questionId, count: 0, latest: 0, reasons: Object.create(null) as Record<string, number>, notes: [] }
    g.count++
    g.latest = Math.max(g.latest, r.createdAt)
    g.reasons[r.reason] = (g.reasons[r.reason] ?? 0) + 1
    if (r.note?.trim()) g.notes.push({ note: r.note.trim(), reason: r.reason, createdAt: r.createdAt })
    by.set(r.questionId, g)
  }
  for (const g of by.values()) g.notes.sort((a, b) => b.createdAt - a.createdAt)
  return [...by.values()].sort((a, b) => b.count - a.count || b.latest - a.latest)
}
