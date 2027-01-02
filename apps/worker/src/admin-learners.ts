/**
 * The admin learner page (L, 2026-12-21): list, one learner's record, and the team's actions.
 * Every route needs Bearer SETTINGS_WRITE_TOKEN (404 without it), like the other /admin routes.
 *
 * State per learner (same rule as the overview): "paid" = a live pass the learner bought;
 * "trial" = no live bought pass but still has access (the trial from sign-up, a launch promo, or
 * days the team added); "expired" = neither.
 */
import { attemptPct, bangkokDay, type KruAttempt, teamNotice } from '@beeready/shared';
import type { Context, Hono } from 'hono';

import { GRANT_PLAN, STATE_SQL, bangkokStarts, buildAccessJoin, logAdminAudit, requireAdminToken } from './admin-stats';
import type { Env } from './env';
import { readJsonLimited } from './http';
import { loadSettings, maxDevices } from './kru/settings';
import { storeFor } from './kru/routes';
import { notify } from './notices';
import type { UserProgress } from './progress-do';
import { promoConfig } from './promo';
import { deleteAccount } from './user-deletion';
import { hashToken } from './auth';

const noStore = { 'Cache-Control': 'private, no-store' };
const DAY = 86_400_000;
const BKK = 7 * 3_600_000;
export { GRANT_PLAN };
const PAGE = 25;

/** A short device label from a user agent: "iPad · แอป BeeReady", "iPhone · LINE", "Mac · Chrome". */
export function deviceLabel(ua: string | null | undefined): string {
  const s = ua ?? '';
  const device = /iPad/i.test(s)
    ? 'iPad'
    : /iPhone/i.test(s)
      ? 'iPhone'
      : /Android/i.test(s)
        ? /Mobile/i.test(s) ? 'Android' : 'แท็บเล็ต Android'
        : /Macintosh|Mac OS X/i.test(s)
          ? 'Mac'
          : /Windows/i.test(s)
            ? 'Windows'
            : /CrOS/i.test(s)
              ? 'Chromebook'
              : /Linux/i.test(s)
                ? 'Linux'
                : 'ไม่ทราบเครื่อง';
  const app = /\bLine\//i.test(s)
    ? 'LINE'
    : /Expo|okhttp|CFNetwork|BeeReady/i.test(s)
      ? 'แอป BeeReady'
      : /Edg\//.test(s)
        ? 'Edge'
        : /Firefox\//.test(s)
          ? 'Firefox'
          : /Chrome\//.test(s)
            ? 'Chrome'
            : /Safari\//.test(s)
              ? 'Safari'
              : '';
  return app ? `${device} · ${app}` : device;
}

/** Records a new sign-in (called from the session create hook). Best effort: never blocks sign-in. */
export async function logDevice(db: D1Database, s: { id: string; userId: string; userAgent?: string | null; createdAt?: Date | number | string }, city: string | null, now = Date.now()) {
  try {
    await db
      .prepare(`INSERT INTO device_log (id, user_id, device, city, created_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (id) DO NOTHING`)
      .bind(s.id, s.userId, deviceLabel(s.userAgent), city ? city.slice(0, 60) : null, now)
      .run();
  } catch (e) {
    console.warn(JSON.stringify({ event: 'device_log_failed', error: String(e) }));
  }
}

/** Marks sessions as ended (sign-out by the device limit or by the team). */
export function endDevices(db: D1Database, ids: string[], by: 'limit' | 'team', now: number): D1PreparedStatement[] {
  return ids.map((id) => db.prepare(`UPDATE device_log SET ended_at = ?2, ended_by = ?3 WHERE id = ?1 AND ended_at IS NULL`).bind(id, now, by));
}

type State = 'paid' | 'trial' | 'expired';

/** SQL pieces shared by the list and the counts. ?1 = now, ?2 = trial cut-off (created on/after = trial left), ?3 = trialDays * DAY. */
const ACCESS_JOIN = buildAccessJoin(false);
const UNTIL_SQL = `CASE
    WHEN ap.paid_until > ?1 THEN MAX(ap.paid_until, COALESCE(ap.grant_until, 0))
    ELSE MAX(COALESCE(ap.paid_until, 0), COALESCE(ap.grant_until, 0), CASE WHEN pc.kind = 'promo' THEN pc.expires_at ELSE 0 END, (((u.created_at + ${BKK}) / ${DAY}) * ${DAY} - ${BKK}) + ?3) END`;

export type LearnerRow = {
  id: string;
  username: string | null;
  email: string | null;
  /** Typed at checkout by an account without an e-mail; not verified. */
  payEmail: string | null;
  providers: string[];
  avatar: string | null;
  state: State;
  plan: string | null;
  until: number;
  createdAt: number;
  lastSeen: number | null;
  devices: number;
};

const PLACEHOLDER = /@[a-z0-9.-]+\.beeready\.invalid$/i;

export async function listLearners(env: Env, q: { search?: string; state?: string; provider?: string; page?: number }, progress?: DurableObjectNamespace<UserProgress>, now = Date.now()) {
  await loadSettings(env.DB);
  const { trialDays } = promoConfig(env);
  const { day } = bangkokStarts(now);
  const trialFrom = day - (trialDays - 1) * DAY;
  const binds: unknown[] = [now, trialFrom, trialDays * DAY];
  const where: string[] = ['COALESCE(u.is_anonymous, 0) = 0'];
  const search = (q.search ?? '').trim().toLowerCase().slice(0, 80);
  if (search) {
    binds.push(`%${search.replace(/[%_\\]/g, (m) => `\\${m}`)}%`);
    const n = binds.length;
    where.push(`(LOWER(u.email) LIKE ?${n} ESCAPE '\\' OR ku.handle LIKE ?${n} ESCAPE '\\' OR LOWER(pe.email) LIKE ?${n} ESCAPE '\\' OR EXISTS (SELECT 1 FROM pp_order o WHERE o.user_id = u.id AND LOWER(o.id) LIKE ?${n} ESCAPE '\\'))`);
  }
  if (q.provider && /^[a-z]{2,20}$/.test(q.provider)) {
    binds.push(q.provider === 'email' ? 'credential' : q.provider);
    where.push(`EXISTS (SELECT 1 FROM account a WHERE a.user_id = u.id AND a.provider_id = ?${binds.length})`);
  }
  const base = `FROM user u LEFT JOIN kru_username ku ON ku.user_id = u.id LEFT JOIN pay_email pe ON pe.user_id = u.id ${ACCESS_JOIN} WHERE ${where.join(' AND ')}`;
  const stateFilter = q.state === 'paid' || q.state === 'trial' || q.state === 'expired' ? q.state : null;
  const page = Math.max(1, Math.min(10_000, Math.floor(q.page ?? 1)));
  const pageSql = `SELECT u.id, u.created_at, ${STATE_SQL} AS state, ${UNTIL_SQL} AS until,
      (SELECT MAX(updated_at) FROM session s WHERE s.user_id = u.id) AS seen_s,
      (SELECT MAX(created_at) FROM device_log d WHERE d.user_id = u.id) AS seen_d
    ${base} ${stateFilter ? `AND ${STATE_SQL} = '${stateFilter}'` : ''}
    ORDER BY MAX(COALESCE(seen_s, 0), COALESCE(seen_d, 0), u.created_at) DESC, u.id
    LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`;
  const [countsRes, pageRes] = await env.DB.batch([
    env.DB.prepare(`SELECT ${STATE_SQL} AS s, COUNT(*) AS n, ?3 AS trial_ms ${base} GROUP BY s`).bind(...binds),
    env.DB.prepare(pageSql).bind(...binds),
  ]);
  const tally = { all: 0, paid: 0, trial: 0, expired: 0 };
  for (const r of countsRes!.results as { s: State; n: number }[]) {
    tally[r.s] = r.n;
    tally.all += r.n;
  }
  const pageRows = pageRes!.results as { id: string; created_at: number; state: State; until: number; seen_s: number | null; seen_d: number | null }[];
  const rows: LearnerRow[] = [];
  const hasKru = new Set<string>();
  if (pageRows.length > 0) {
    const ids = pageRows.map((r) => r.id);
    const ph = ids.map((_, i) => `?${i + 2}`).join(',');
    const detailRes = await env.DB.prepare(
      `SELECT u.id, u.email, pe.email AS pay_email, u.image, ku.handle,
         (SELECT plan FROM pass WHERE user_id = u.id AND revoked_at IS NULL AND plan != '${GRANT_PLAN}' AND expires_at > ?1 ORDER BY expires_at DESC LIMIT 1) AS plan,
         (SELECT GROUP_CONCAT(provider_id) FROM account a WHERE a.user_id = u.id) AS providers,
         (SELECT COUNT(*) FROM session s WHERE s.user_id = u.id AND s.expires_at > ?1) AS devices,
         EXISTS (SELECT 1 FROM kru_learner kl WHERE kl.user_id = u.id) AS has_kru
       FROM user u
       LEFT JOIN kru_username ku ON ku.user_id = u.id
       LEFT JOIN pay_email pe ON pe.user_id = u.id
       WHERE u.id IN (${ph})`,
    )
      .bind(now, ...ids)
      .all<{ id: string; email: string; pay_email: string | null; image: string | null; handle: string | null; plan: string | null; providers: string | null; devices: number; has_kru: number }>();
    const details = new Map(detailRes.results.map((d) => [d.id, d]));
    for (const r of pageRows) {
      const d = details.get(r.id);
      if (!d) continue;
      if (d.has_kru) hasKru.add(r.id);
      rows.push({
        id: r.id,
        username: d.handle,
        email: PLACEHOLDER.test(d.email) ? null : d.email,
        payEmail: d.pay_email,
        providers: (d.providers ?? '').split(',').filter(Boolean).map((p) => (p === 'credential' ? 'email' : p)),
        avatar: d.image,
        state: r.state,
        plan: d.plan,
        until: r.until,
        createdAt: r.created_at,
        lastSeen: Math.max(r.seen_s ?? 0, r.seen_d ?? 0) || null,
        devices: d.devices,
      });
    }
  }
  // The avatar lives in the learner's own progress object (register step 2); skip DO wakeups for non-Kru learners.
  if (progress) {
    await Promise.all(
      rows.map(async (r) => {
        if (!hasKru.has(r.id)) {
          r.avatar = null;
          return;
        }
        try {
          const p = (await storeFor(progress, r.id).getProfile()) as { avatar?: { id?: string; color?: string } } | null;
          r.avatar = p?.avatar?.id ? `${p.avatar.id}|${p.avatar.color ?? ''}` : null;
        } catch {
          r.avatar = null;
        }
      }),
    );
  }
  const total = stateFilter ? tally[stateFilter] : tally.all;
  return { counts: tally, rows, page, pages: Math.max(1, Math.ceil(total / PAGE)), total, maxDevices: maxDevices() };
}

export async function learnerDetail(env: Env, progress: DurableObjectNamespace<UserProgress>, id: string, now = Date.now()) {
  await loadSettings(env.DB);
  const db = env.DB;
  const user = await db.prepare(`SELECT id, email, image, created_at, is_anonymous FROM user WHERE id = ?`).bind(id).first<{ id: string; email: string; image: string | null; created_at: number; is_anonymous: number | null }>();
  if (!user || user.is_anonymous) return null;

  type Prof = { birthday?: string; majorId?: string; avatar?: unknown };
  const loadStore = async (): Promise<{ profile: Prof | null; enrolledAt: number | null; attempts: KruAttempt[] }> => {
    try {
      return (await storeFor(progress, id).learnerSummary()) as { profile: Prof | null; enrolledAt: number | null; attempts: KruAttempt[] };
    } catch (e) {
      console.warn(JSON.stringify({ event: 'admin_learner_store_failed', error: String(e) }));
      return { profile: null, enrolledAt: null, attempts: [] };
    }
  };

  const [[accounts, handle, passes, orders, claim, devices, live, notes, grants, passAgg, payMail], storeData] = await Promise.all([
    db.batch([
      db.prepare(`SELECT provider_id, password IS NOT NULL AS has_password, created_at, updated_at FROM account WHERE user_id = ? ORDER BY created_at`).bind(id),
      db.prepare(`SELECT handle FROM kru_username WHERE user_id = ?`).bind(id),
      db.prepare(`SELECT p.id, p.plan, p.amount_thb, p.created_at, p.starts_at, p.expires_at, p.revoked_at, p.method, p.slip_key IS NOT NULL AS has_slip, s.rowid AS seq FROM pass p LEFT JOIN pass_sale s ON s.id = p.id WHERE p.user_id = ? ORDER BY p.created_at DESC LIMIT 50`).bind(id),
      db.prepare(`SELECT id, plan, amount_thb, status, reason, slip_amount, slip_key IS NOT NULL AS has_slip, created_at, paid_at, checked_at FROM pp_order WHERE user_id = ? AND status != 'open' ORDER BY created_at DESC LIMIT 50`).bind(id),
      db.prepare(`SELECT kind, ref, claimed_at, expires_at FROM promo_claim WHERE user_id = ?`).bind(id),
      db.prepare(`SELECT id, device, city, created_at, ended_at, ended_by FROM device_log WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`).bind(id),
      db.prepare(`SELECT id, updated_at, user_agent, created_at FROM session WHERE user_id = ? AND expires_at > ?`).bind(id, now),
      db.prepare(`SELECT id, author, body, created_at FROM admin_note WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`).bind(id),
      db.prepare(`SELECT id, days, reason, message, author, created_at, until FROM day_grant WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`).bind(id),
      db.prepare(
        `SELECT MAX(CASE WHEN plan != '${GRANT_PLAN}' THEN expires_at END) AS bought,
                MAX(CASE WHEN plan = '${GRANT_PLAN}' THEN expires_at END) AS granted
         FROM pass WHERE user_id = ? AND revoked_at IS NULL`,
      ).bind(id),
      db.prepare(`SELECT email FROM pay_email WHERE user_id = ?`).bind(id),
    ]),
    loadStore(),
  ]);

  type Acc = { provider_id: string; has_password: number; created_at: number; updated_at: number };
  type Sess = { id: string; updated_at: number; user_agent: string | null; created_at: number };
  const liveRows = live!.results as Sess[];
  const liveIds = new Map(liveRows.map((s) => [s.id, s]));
  const logged = (devices!.results as { id: string; device: string; city: string | null; created_at: number; ended_at: number | null; ended_by: string | null }[]).map((d) => ({
    device: d.device,
    city: d.city,
    firstAt: d.created_at,
    lastAt: liveIds.get(d.id)?.updated_at ?? d.ended_at ?? null,
    active: liveIds.has(d.id),
    endedBy: liveIds.has(d.id) ? null : d.ended_by,
  }));
  // Sessions from before the device log existed still show, as active devices.
  const known = new Set((devices!.results as { id: string }[]).map((d) => d.id));
  for (const s of liveRows) if (!known.has(s.id)) logged.unshift({ device: deviceLabel(s.user_agent), city: null, firstAt: s.created_at, lastAt: s.updated_at, active: true, endedBy: null });

  const { profile, enrolledAt, attempts } = storeData;
  const accs = accounts!.results as Acc[];
  const cred = accs.find((a) => a.provider_id === 'credential');
  const claimRow = claim!.results[0] as { kind: string; ref: string | null; claimed_at: number; expires_at: number } | undefined;
  const agg = passAgg!.results[0] as { bought: number | null; granted: number | null } | undefined;
  const access = computeAccessEnd(env, user.created_at, enrolledAt, agg?.bought ?? null, agg?.granted ?? null, claimRow?.kind === 'promo' ? claimRow.expires_at : null, now);
  return {
    id: user.id,
    username: (handle!.results[0] as { handle: string } | undefined)?.handle ?? null,
    email: PLACEHOLDER.test(user.email) ? null : user.email,
    payEmail: (payMail!.results[0] as { email: string } | undefined)?.email ?? null,
    createdAt: user.created_at,
    providers: accs.map((a) => (a.provider_id === 'credential' ? 'email' : a.provider_id)),
    password: cred ? { set: !!cred.has_password, changedAt: cred.updated_at } : null,
    profile: profile !== null ? { birthday: profile.birthday ?? null, majorId: profile.majorId ?? null, avatar: (profile.avatar as { id?: string; color?: string } | undefined) ?? null } : null,
    access,
    passes: (passes!.results as { id: string; plan: string; amount_thb: number; created_at: number; starts_at: number; expires_at: number; revoked_at: number | null; method: string | null; has_slip: number; seq: number | null }[]).map((p) => ({
      id: p.id,
      // Same number as the learner's receipt (billing.paymentHistory).
      receiptNo: p.plan === GRANT_PLAN ? null : `BR-${new Date(p.created_at + BKK).getUTCFullYear() + 543}-${String(p.seq ?? 0).padStart(6, '0')}`,
      plan: p.plan,
      amount: p.amount_thb,
      createdAt: p.created_at,
      startsAt: p.starts_at,
      expiresAt: p.expires_at,
      refunded: p.revoked_at !== null,
      hasSlip: !!p.has_slip,
      // Null on older Stripe rows: the admin says so rather than guessing.
      method: p.id.startsWith('pp_') ? 'promptpay' : p.method,
    })),
    orders: (orders!.results as { id: string; plan: string; amount_thb: number; status: string; reason: string | null; slip_amount: number | null; has_slip: number; created_at: number; paid_at: number | null; checked_at: number | null }[]).map((o) => ({
      id: o.id,
      plan: o.plan,
      amount: o.amount_thb,
      status: o.status,
      reason: o.reason,
      slipAmount: o.slip_amount,
      hasSlip: !!o.has_slip,
      createdAt: o.created_at,
      paidAt: o.paid_at,
      checkedAt: o.checked_at,
    })),
    promo: claimRow ?? null,
    devices: logged,
    maxDevices: maxDevices(),
    notes: notes!.results as { id: string; author: string; body: string; created_at: number }[],
    grants: grants!.results as { id: string; days: number; reason: string; message: string | null; author: string; created_at: number; until: number }[],
    learning: attempts
      .filter((a) => a.finishedAt !== null)
      .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
      .slice(0, 20)
      .map((a) => ({ at: a.finishedAt, kind: a.kind, refId: a.refId, title: a.title ?? null, pct: attemptPct(a), correct: a.correct, total: a.total })),
  };
}

/** When the learner's access ends today (Bangkok day boundary): the later of a pass, a promo, and the trial. */
function computeAccessEnd(
  env: Env,
  createdAt: number,
  enrolledAt: number | null,
  boughtRaw: number | null,
  grantedRaw: number | null,
  promoRaw: number | null,
  now: number,
) {
  const { trialDays } = promoConfig(env);
  const trialEnd = bangkokStarts(enrolledAt ?? createdAt).day + trialDays * DAY;
  const bought = boughtRaw ?? 0;
  const until = Math.max(bought, grantedRaw ?? 0, promoRaw ?? 0, trialEnd);
  const state: State = bought > now ? 'paid' : until > now ? 'trial' : 'expired';
  return { state, until, trialEnd, bought: bought || null };
}

function bad(c: Context, error: string, status: 400 | 404 | 409 = 400) {
  return c.json({ error }, status, noStore);
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+\n/g, '\n').slice(0, max) : '');

export function adminLearnerRoutes<E extends { Bindings: Env }>(app: Hono<E>, progress: (c: Context<E>) => DurableObjectNamespace<UserProgress>) {
  app.get('/admin/learners', async (c) => {
    const denied = await requireAdminToken(c, 'read');
    if (denied) return denied;
    const page = Number(c.req.query('page')) || 1;
    const out = await listLearners(c.env, { search: c.req.query('q'), state: c.req.query('state'), provider: c.req.query('provider'), page }, progress(c));
    logAdminAudit(c, 'learners.list', {
      hasSearch: Boolean(c.req.query('q')?.trim()),
      state: c.req.query('state') ?? null,
      provider: c.req.query('provider') ?? null,
      page,
      count: out.rows.length,
    });
    return c.json(out, 200, noStore);
  });

  app.get('/admin/learners/:id', async (c) => {
    const denied = await requireAdminToken(c, 'read');
    if (denied) return denied;
    const id = c.req.param('id');
    const out = await learnerDetail(c.env, progress(c), id);
    logAdminAudit(c, 'learners.read', { learnerId: id, found: Boolean(out) });
    return out ? c.json(out, 200, noStore) : bad(c, 'not_found', 404);
  });

  app.post('/admin/learners/:id/grant', async (c) => {
    const denied = await requireAdminToken(c, 'learners');
    if (denied) return denied;
    const parsed = await readJsonLimited<{ days?: unknown; reason?: unknown; message?: unknown; author?: unknown }>(c.req.raw, 8192);
    if (!parsed.ok) return bad(c, 'bad_body');
    const days = Number(parsed.data.days);
    const reason = clean(parsed.data.reason, 300);
    const message = clean(parsed.data.message, 600) || null;
    const author = clean(parsed.data.author, 80);
    if (!Number.isInteger(days) || days < 1 || days > 366) return bad(c, 'bad_days');
    if (!reason) return bad(c, 'reason_required');
    if (!author) return bad(c, 'author_required');
    const id = c.req.param('id');
    await loadSettings(c.env.DB);
    const user = await c.env.DB.prepare(`SELECT created_at FROM user WHERE id = ? AND COALESCE(is_anonymous, 0) = 0`).bind(id).first<{ created_at: number }>();
    if (!user) return bad(c, 'not_found', 404);
    let enrolledAt: number | null = null;
    try {
      enrolledAt = (await storeFor(progress(c), id).enrolledAt()) as number | null;
    } catch {
      enrolledAt = null;
    }
    const { trialDays } = promoConfig(c.env);
    const trialEnd = bangkokStarts(enrolledAt ?? user.created_at).day + trialDays * DAY;
    const now = Date.now();
    const grantMs = days * DAY;
    const grantId = `grant_${crypto.randomUUID()}`;
    // Compute stack start/end inside SQL so concurrent grants stack instead of overwriting each other.
    const stackStartSql = `MAX(?3, COALESCE((SELECT MAX(expires_at) FROM pass WHERE user_id = ?2 AND revoked_at IS NULL), 0), COALESCE((SELECT expires_at FROM promo_claim WHERE user_id = ?2 AND kind = 'promo'), 0), ?4)`;
    const [passRes, _grantRes, readRes] = await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO pass (id, user_id, plan, amount_thb, created_at, starts_at, expires_at)
         SELECT ?1, ?2, '${GRANT_PLAN}', 0, ?3, ${stackStartSql}, ${stackStartSql} + ?5
         WHERE EXISTS (SELECT 1 FROM user WHERE id = ?2 AND COALESCE(is_anonymous, 0) = 0)`,
      ).bind(grantId, id, now, trialEnd, grantMs),
      c.env.DB.prepare(
        `INSERT INTO day_grant (id, user_id, days, reason, message, author, created_at, until)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, p.expires_at
         FROM pass p
         WHERE p.id = ?1 AND p.user_id = ?2 AND EXISTS (SELECT 1 FROM user WHERE id = ?2 AND COALESCE(is_anonymous, 0) = 0)`,
      ).bind(grantId, id, days, reason, message, author, now),
      c.env.DB.prepare(`SELECT expires_at FROM pass WHERE id = ?1 AND user_id = ?2`).bind(grantId, id),
    ]);
    if ((passRes!.meta.changes ?? 0) !== 1) return bad(c, 'not_found', 404);
    const until = (readRes!.results[0] as { expires_at: number }).expires_at;
    // The team's message: the learner's inbox, and by email (notices.ts; the learner can switch the email off).
    let mailed = false;
    if (message) {
      try {
        const sent = await notify(c.env, id, teamNotice(message, days, bangkokDay(until)), { dedupe: `team:${grantId}`, now, team: { message, days, until } });
        mailed = sent.email;
      } catch (e) {
        console.warn(JSON.stringify({ event: 'grant_notice_failed', error: String(e).slice(0, 120) }));
      }
    }
    logAdminAudit(c, 'learners.grant', { learnerId: id, grantId, days, hasMessage: Boolean(message), mailed });
    return c.json({ ok: true, until, mailed }, 200, noStore);
  });

  app.post('/admin/learners/:id/notes', async (c) => {
    const denied = await requireAdminToken(c, 'learners');
    if (denied) return denied;
    const parsed = await readJsonLimited<{ body?: unknown; author?: unknown; ref?: unknown }>(c.req.raw, 8192);
    if (!parsed.ok) return bad(c, 'bad_body');
    const body = clean(parsed.data.body, 1000);
    const author = clean(parsed.data.author, 80);
    if (!body || !author) return bad(c, 'body_required');
    const id = c.req.param('id');
    const ref = typeof parsed.data.ref === 'string' && /^pp_[0-9a-f]{32}$/.test(parsed.data.ref) ? parsed.data.ref : null;
    const res = await c.env.DB.prepare(
      `INSERT INTO admin_note (id, user_id, author, body, created_at, ref) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?2)`,
    )
      .bind(crypto.randomUUID(), id, author, body, Date.now(), ref)
      .run();
    if ((res.meta.changes ?? 0) !== 1) return bad(c, 'not_found', 404);
    logAdminAudit(c, 'learners.note_add', { learnerId: id, ref });
    return c.json({ ok: true }, 200, noStore);
  });

  app.post('/admin/learners/:id/sign-out', async (c) => {
    const denied = await requireAdminToken(c, 'learners');
    if (denied) return denied;
    const id = c.req.param('id');
    const now = Date.now();
    const { results } = await c.env.DB.prepare(`SELECT id, token FROM session WHERE user_id = ?`).bind(id).all<{ id: string; token: string }>();
    const stmts: D1PreparedStatement[] = [];
    for (const s of results) {
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO session_eviction (token_hash, evicted_at) VALUES (?1, ?2) ON CONFLICT (token_hash) DO UPDATE SET evicted_at = excluded.evicted_at`,
        ).bind(await hashToken(s.token), now),
      );
    }
    stmts.push(...endDevices(c.env.DB, results.map((s) => s.id), 'team', now));
    stmts.push(c.env.DB.prepare(`DELETE FROM session WHERE user_id = ?`).bind(id));
    await c.env.DB.batch(stmts);
    logAdminAudit(c, 'learners.sign_out', { learnerId: id, signedOut: results.length });
    return c.json({ ok: true, signedOut: results.length }, 200, noStore);
  });

  app.delete('/admin/learners/:id', async (c) => {
    const denied = await requireAdminToken(c, 'learners');
    if (denied) return denied;
    const id = c.req.param('id');
    const user = await c.env.DB.prepare(`SELECT id FROM user WHERE id = ? AND COALESCE(is_anonymous, 0) = 0`).bind(id).first();
    if (!user) return bad(c, 'not_found', 404);
    const { usersDeleted } = await deleteAccount(c.env.DB, progress(c), id, `admin_${crypto.randomUUID()}`, Date.now(), c.env.SLIP_R2);
    logAdminAudit(c, 'learners.delete', { learnerId: id, ok: usersDeleted === 1 });
    return c.json({ ok: usersDeleted === 1 }, 200, noStore);
  });
}
