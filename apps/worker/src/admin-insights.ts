/**
 * The admin insight page's numbers (GET /api/admin/insights?days=7|30|90, anything else = all time;
 * Bearer SETTINGS_WRITE_TOKEN, 404 without it). Totals only: no names, emails or user IDs.
 *
 * Steps are counted in taps, not people (src/funnel.ts), and only on the website. Payments are bought
 * passes that were not refunded; their source is the tag the account first came with.
 *
 * Our own tests are kept apart: open the site with ?ref=br-test first, and every step after it lands
 * in `tests` instead of the real numbers.
 */
import type { Hono } from 'hono';

import { bangkokStarts, GRANT_PLAN, requireAdminToken } from './admin-stats';
import type { Env } from './env';
import { bangkokDay, FUNNEL_EVENTS, type FunnelEvent } from './funnel';

const DAY = 86_400_000;
/** Payments up to this Bangkok day were our own live payment tests, made before the test tag existed. */
const PAID_TESTS_UNTIL = '2026-12-25';
/** At most this many tags are listed per source and in the test list (the totals include all). */
const MAX_TAGS = 20;

export const SOURCES = ['none', 'instagram', 'youtube', 'facebook', 'tiktok', 'line', 'other'] as const;
export type SourceKey = (typeof SOURCES)[number];

const TEST_WORD = /^(br|fb|fbg|fbgroup|ig|yt|tt|line|qr)?test\d*$/;
/** A tag one of us used: a part of it is "test", alone or after a channel name (br-test, fbtest, fbg-test2). */
export function isTestTag(ref: string): boolean {
  return ref.split(/[-_]/).some((part) => TEST_WORD.test(part));
}

/** The channel a tag belongs to, from its first part (fb-new-year, ig-bio, yt-about). */
export function sourceOf(ref: string): SourceKey {
  if (!ref) return 'none';
  const head = ref.split(/[-_]/)[0]!;
  if (head === 'ig' || head === 'instagram') return 'instagram';
  if (head === 'yt' || head === 'youtube') return 'youtube';
  if (head === 'fb' || head === 'fbg' || head === 'fbgroup' || head === 'facebook') return 'facebook';
  if (head === 'tt' || head === 'tiktok') return 'tiktok';
  if (head === 'line') return 'line';
  return 'other';
}

export type SourceCounts = { freeStart: number; registerStart: number; registerDone: number; paid: number };
export type SourceRow = SourceCounts & { key: SourceKey; tags: (SourceCounts & { ref: string })[] };
export type TestTag = { ref: string; freeStart: number; freeDone: number; registerStart: number };
export type AdminInsights = {
  /** First Bangkok day with any count (YYYY-MM-DD), or null before the first one. */
  since: string | null;
  steps: Record<FunnelEvent, number> & { paid: number };
  sources: SourceRow[];
  tests: { taps: number; tags: TestTag[]; payments: { plan: string; amount: number; method: string | null; at: number }[] };
};

type CountRow = { event: string; ref: string; n: number };
type PassRow = { plan: string; amount: number; method: string | null; at: number; ref: string };

const zero = (): SourceCounts => ({ freeStart: 0, registerStart: 0, registerDone: 0, paid: 0 });
const total = (c: SourceCounts) => c.freeStart + c.registerStart + c.registerDone + c.paid;
const COLUMN: Partial<Record<string, Exclude<keyof SourceCounts, 'paid'>>> = { free_start: 'freeStart', register_start: 'registerStart', register_done: 'registerDone' };
const TEST_COLUMN: Partial<Record<string, Exclude<keyof TestTag, 'ref'>>> = { free_start: 'freeStart', free_done: 'freeDone', register_start: 'registerStart' };

export async function adminInsights(env: Env, days: number, now = Date.now()): Promise<AdminInsights> {
  // Whole Bangkok days, today included.
  const from = days ? bangkokStarts(now).day - (days - 1) * DAY : 0;
  const [first, counts, passes] = await env.DB.batch([
    env.DB.prepare(`SELECT MIN(day) AS day FROM funnel_count`),
    env.DB.prepare(`SELECT event, ref, SUM(n) AS n FROM funnel_count WHERE day >= ?1 GROUP BY event, ref`).bind(bangkokDay(from)),
    env.DB
      .prepare(
        `SELECT p.plan, p.amount_thb AS amount, p.method, p.created_at AS at, COALESCE(s.ref, '') AS ref
         FROM pass p LEFT JOIN signup_source s ON s.user_id = p.user_id
         WHERE p.created_at >= ?1 AND p.revoked_at IS NULL AND p.plan != '${GRANT_PLAN}'
         ORDER BY p.created_at DESC`,
      )
      .bind(from),
  ]);

  const steps = { ...Object.fromEntries(FUNNEL_EVENTS.map((e) => [e, 0])), paid: 0 } as AdminInsights['steps'];
  const byTag = new Map<string, SourceCounts>();
  const tests = new Map<string, TestTag>();
  const tagRow = (ref: string) => {
    let row = byTag.get(ref);
    if (!row) byTag.set(ref, (row = zero()));
    return row;
  };

  for (const { event, ref, n } of counts!.results as CountRow[]) {
    if (isTestTag(ref)) {
      const column = TEST_COLUMN[event];
      if (!column) continue;
      const row = tests.get(ref) ?? { ref, freeStart: 0, freeDone: 0, registerStart: 0 };
      row[column] += n;
      tests.set(ref, row);
      continue;
    }
    if (event in steps) steps[event as FunnelEvent] += n;
    const column = COLUMN[event];
    if (column) tagRow(ref)[column] += n;
  }

  const payments: AdminInsights['tests']['payments'] = [];
  for (const { plan, amount, method, at, ref } of passes!.results as PassRow[]) {
    if (isTestTag(ref) || bangkokDay(at) <= PAID_TESTS_UNTIL) {
      payments.push({ plan, amount, method, at });
      continue;
    }
    steps.paid += 1;
    tagRow(ref).paid += 1;
  }

  const sources = SOURCES.map((key): SourceRow => {
    const tags = [...byTag].filter(([ref]) => sourceOf(ref) === key).map(([ref, c]) => ({ ref, ...c }));
    const sum = zero();
    for (const t of tags) for (const k of Object.keys(sum) as (keyof SourceCounts)[]) sum[k] += t[k];
    return { key, ...sum, tags: key === 'none' ? [] : tags.sort((a, b) => total(b) - total(a) || a.ref.localeCompare(b.ref)).slice(0, MAX_TAGS) };
  });

  const testTags = [...tests.values()];
  const taps = (t: TestTag) => t.freeStart + t.freeDone + t.registerStart;
  return {
    since: (first!.results[0] as { day: string | null } | undefined)?.day ?? null,
    steps,
    sources,
    tests: {
      taps: testTags.reduce((s, t) => s + taps(t), 0),
      tags: testTags.sort((a, b) => taps(b) - taps(a) || a.ref.localeCompare(b.ref)).slice(0, MAX_TAGS),
      payments,
    },
  };
}

export function adminInsightsRoutes<E extends { Bindings: Env }>(app: Hono<E>) {
  app.get('/admin/insights', async (c) => {
    const denied = await requireAdminToken(c);
    if (denied) return denied;
    const d = Number(c.req.query('days'));
    return c.json(await adminInsights(c.env, d === 7 || d === 30 || d === 90 ? d : 0), 200, { 'Cache-Control': 'private, no-store' });
  });
}
