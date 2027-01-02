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

import { bangkokStarts, GRANT_PLAN, logAdminAudit, requireAdminToken } from './admin-stats';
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

export type SourceCounts = { visits: number; freeStart: number; registerStart: number; registerDone: number; paid: number };
export type SourceRow = SourceCounts & { key: SourceKey; tags: (SourceCounts & { ref: string })[] };
export type TestTag = { ref: string; freeStart: number; freeDone: number; registerStart: number };
export type AdminInsights = {
  /** First Bangkok day with any count (YYYY-MM-DD), or null before the first one. */
  since: string | null;
  /** First Bangkok day with a counted visit: visits were added later than the other steps. */
  visitsSince: string | null;
  steps: Record<FunnelEvent, number> & { paid: number };
  sources: SourceRow[];
  tests: { taps: number; tags: TestTag[]; payments: { plan: string; amount: number; method: string | null; at: number }[] };
};

/** Payments before 2026-12-26 00:00 Bangkok (UTC+7) are legacy live payment tests. */
const PAID_TESTS_BEFORE = Date.UTC(2026, 11, 25, 17, 0, 0);
/** Safety bounds on grouped/detail scans returned to the admin insights endpoint. */
const MAX_FUNNEL_GROUPS = 10_000;
const MAX_PASS_REFS = 5_000;
const MAX_TEST_PAYMENTS = 500;

type CountRow = { event: string; ref: string; n: number };
type PassAggRow = { ref: string; n: number };
type TestPassRow = { plan: string; amount: number; method: string | null; at: number; ref: string };

const zero = (): SourceCounts => ({ visits: 0, freeStart: 0, registerStart: 0, registerDone: 0, paid: 0 });
const total = (c: SourceCounts) => c.visits + c.freeStart + c.registerStart + c.registerDone + c.paid;
const COLUMN: Partial<Record<string, Exclude<keyof SourceCounts, 'paid'>>> = { visit: 'visits', free_start: 'freeStart', register_start: 'registerStart', register_done: 'registerDone' };
const TEST_COLUMN: Partial<Record<string, Exclude<keyof TestTag, 'ref'>>> = { free_start: 'freeStart', free_done: 'freeDone', register_start: 'registerStart' };

export async function adminInsights(env: Env, days: number, now = Date.now()): Promise<AdminInsights> {
  // Whole Bangkok days, today included.
  const from = days ? bangkokStarts(now).day - (days - 1) * DAY : 0;
  const realFrom = Math.max(from, PAID_TESTS_BEFORE);
  const [first, counts, passAgg, testPasses] = await env.DB.batch([
    env.DB.prepare(`SELECT MIN(day) AS day, MIN(CASE WHEN event = 'visit' THEN day END) AS visits FROM funnel_count`),
    env.DB
      .prepare(`SELECT event, ref, SUM(n) AS n FROM funnel_count WHERE day >= ?1 GROUP BY event, ref ORDER BY n DESC LIMIT ?2`)
      .bind(bangkokDay(from), MAX_FUNNEL_GROUPS),
    env.DB
      .prepare(
        `SELECT COALESCE(s.ref, '') AS ref, COUNT(*) AS n
         FROM pass p LEFT JOIN signup_source s ON s.user_id = p.user_id
         WHERE p.revoked_at IS NULL AND p.created_at >= ?1 AND p.plan != '${GRANT_PLAN}'
         GROUP BY COALESCE(s.ref, '')
         ORDER BY n DESC
         LIMIT ?2`,
      )
      .bind(realFrom, MAX_PASS_REFS),
    env.DB
      .prepare(
        `SELECT p.plan, p.amount_thb AS amount, p.method, p.created_at AS at, COALESCE(s.ref, '') AS ref
         FROM pass p LEFT JOIN signup_source s ON s.user_id = p.user_id
         WHERE p.revoked_at IS NULL AND p.created_at >= ?1 AND p.plan != '${GRANT_PLAN}'
           AND (p.created_at < ?2 OR s.ref LIKE '%test%')
         ORDER BY p.created_at DESC
         LIMIT ?3`,
      )
      .bind(from, PAID_TESTS_BEFORE, MAX_TEST_PAYMENTS),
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

  for (const { ref, n } of passAgg!.results as PassAggRow[]) {
    if (isTestTag(ref)) continue;
    steps.paid += n;
    tagRow(ref).paid += n;
  }

  const payments: AdminInsights['tests']['payments'] = [];
  for (const { plan, amount, method, at, ref } of testPasses!.results as TestPassRow[]) {
    if (isTestTag(ref) || bangkokDay(at) <= PAID_TESTS_UNTIL) {
      payments.push({ plan, amount, method, at });
    }
  }

  const sources = SOURCES.map((key): SourceRow => {
    const tags = [...byTag].filter(([ref]) => sourceOf(ref) === key).map(([ref, c]) => ({ ref, ...c }));
    const sum = zero();
    for (const t of tags) for (const k of Object.keys(sum) as (keyof SourceCounts)[]) sum[k] += t[k];
    return { key, ...sum, tags: key === 'none' ? [] : tags.sort((a, b) => total(b) - total(a) || a.ref.localeCompare(b.ref)).slice(0, MAX_TAGS) };
  });

  const began = first!.results[0] as { day: string | null; visits: string | null } | undefined;
  const testTags = [...tests.values()];
  const taps = (t: TestTag) => t.freeStart + t.freeDone + t.registerStart;
  return {
    since: began?.day ?? null,
    visitsSince: began?.visits ?? null,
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
    const denied = await requireAdminToken(c, 'read');
    if (denied) return denied;
    const d = Number(c.req.query('days'));
    const days = d === 7 || d === 30 || d === 90 ? d : 0;
    logAdminAudit(c, 'insights.read', { days: days || null });
    return c.json(await adminInsights(c.env, days), 200, { 'Cache-Control': 'private, no-store' });
  });
}
