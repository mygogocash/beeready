/**
 * The admin slip queue (L, 2026-12-21): tabs, one order's case, and the team's actions on amounts
 * that do not match. Bearer SETTINGS_WRITE_TOKEN on every route (404 without it).
 *
 * Tabs: review = the team checks by eye; mismatch = paid more or less (the learner talks to us on
 * LINE), including an overpaid order granted but not refunded yet; auto = the slip check passed it;
 * team = the team approved it; closed = did not pass, or refunded.
 */
import { SLIP_MAX_BYTES, type PassPlan } from '@beeready/shared';
import type { Hono } from 'hono';

import { bangkokStarts, requireAdminToken } from './admin-stats';
import { grantPassStatements } from './billing';
import type { Env } from './env';
import { detectSlipImageType, readBytesLimited } from './http';
import { deleteSlipObject, ID_RE, SLIP_TYPES } from './promptpay';

const noStore = { 'Cache-Control': 'private, no-store' };
const DAY = 86_400_000;
export const SLIP_TABS = ['review', 'mismatch', 'auto', 'team', 'closed'] as const;
export type SlipTab = (typeof SLIP_TABS)[number];

const TAB_SQL: Record<SlipTab, string> = {
  review: `o.status = 'review'`,
  mismatch: `((o.status = 'rejected' AND o.reason = 'amount') OR (o.status = 'paid' AND o.slip_amount > o.amount_thb + 0.001 AND o.refund_thb IS NULL))`,
  auto: `o.status = 'paid' AND o.decided_by IS NULL AND NOT (o.slip_amount > o.amount_thb + 0.001 AND o.refund_thb IS NULL)`,
  team: `o.status = 'paid' AND o.decided_by IS NOT NULL AND NOT (o.slip_amount > o.amount_thb + 0.001 AND o.refund_thb IS NULL)`,
  closed: `o.status = 'rejected' AND COALESCE(o.reason, '') != 'amount'`,
};
/** Tabs that keep their whole list; the others show the chosen period only. */
const OPEN_TABS: SlipTab[] = ['review', 'mismatch'];

type Row = {
  id: string;
  user_id: string;
  handle: string | null;
  email: string | null;
  plan: string;
  amount_thb: number;
  status: string;
  reason: string | null;
  slip_amount: number | null;
  slip_key: string | null;
  extra_key: string | null;
  refund_key: string | null;
  extra_thb: number | null;
  refund_thb: number | null;
  created_at: number;
  checked_at: number | null;
  paid_at: number | null;
  decided_by: string | null;
  decided_at: number | null;
  trans_ref: string | null;
};

function shape(r: Row) {
  return {
    id: r.id,
    userId: r.user_id,
    username: r.handle,
    email: r.email && !/\.beeready\.invalid$/i.test(r.email) ? r.email : null,
    plan: r.plan,
    amount: r.amount_thb,
    status: r.status,
    reason: r.reason,
    slipAmount: r.slip_amount,
    hasSlip: !!r.slip_key,
    hasExtra: !!r.extra_key,
    hasRefund: !!r.refund_key,
    extraThb: r.extra_thb,
    refundThb: r.refund_thb,
    createdAt: r.created_at,
    checkedAt: r.checked_at,
    paidAt: r.paid_at,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    transRef: r.trans_ref ? `…${r.trans_ref.slice(-6)}` : null,
  };
}

const SELECT = `SELECT o.id, o.user_id, ku.handle, u.email, o.plan, o.amount_thb, o.status, o.reason, o.slip_amount, o.slip_key, o.extra_key,
    o.refund_key, o.extra_thb, o.refund_thb, o.created_at, o.checked_at, o.paid_at, o.decided_by, o.decided_at, o.trans_ref
  FROM pp_order o LEFT JOIN user u ON u.id = o.user_id LEFT JOIN kru_username ku ON ku.user_id = o.user_id`;

export async function slipQueue(env: Env, tab: SlipTab, days: number | null, now = Date.now()) {
  const db = env.DB;
  const since = days ? now - days * DAY : 0;
  const { month } = bangkokStarts(now);
  const count = (t: SlipTab) =>
    db.prepare(`SELECT COUNT(*) AS n FROM pp_order o WHERE ${TAB_SQL[t]}${OPEN_TABS.includes(t) ? '' : ' AND o.created_at >= ?1'}`).bind(...(OPEN_TABS.includes(t) ? [] : [since]));
  const [rows, ...rest] = await db.batch([
    db.prepare(`${SELECT} WHERE ${TAB_SQL[tab]}${OPEN_TABS.includes(tab) ? '' : ' AND o.created_at >= ?1'} ORDER BY o.created_at ${OPEN_TABS.includes(tab) ? 'ASC' : 'DESC'} LIMIT 200`).bind(...(OPEN_TABS.includes(tab) ? [] : [since])),
    ...SLIP_TABS.map(count),
    db.prepare(
      `SELECT COALESCE(SUM(CASE WHEN status = 'paid' THEN amount_thb END), 0) AS total,
              SUM(status = 'paid') AS orders,
              SUM(status = 'paid' AND decided_by IS NULL) AS auto,
              SUM(status = 'paid' AND decided_by IS NOT NULL) AS team,
              SUM(status = 'rejected' AND (decided_by IS NOT NULL OR reason = 'refunded')) AS closed
       FROM pp_order WHERE created_at >= ?1 AND status != 'open'`,
    ).bind(month),
    db.prepare(`SELECT MIN(created_at) AS t FROM pp_order o WHERE ${TAB_SQL.review} OR ${TAB_SQL.mismatch}`),
  ]);
  const counts = Object.fromEntries(SLIP_TABS.map((t, i) => [t, ((rest[i]!.results[0] as { n: number } | undefined)?.n ?? 0)])) as Record<SlipTab, number>;
  const m = rest[SLIP_TABS.length]!.results[0] as { total: number; orders: number | null; auto: number | null; team: number | null; closed: number | null };
  const oldest = (rest[SLIP_TABS.length + 1]!.results[0] as { t: number | null } | undefined)?.t ?? null;
  return {
    tab,
    days,
    counts,
    month: { total: m.total ?? 0, orders: m.orders ?? 0, auto: m.auto ?? 0, team: m.team ?? 0, closed: m.closed ?? 0 },
    oldestWaitingAt: oldest,
    rows: (rows!.results as Row[]).map(shape),
  };
}

const FILE_COL = { slip: 'slip_key', extra: 'extra_key', refund: 'refund_key' } as const;

export function adminSlipRoutes<E extends { Bindings: Env }>(app: Hono<E>) {
  app.get('/admin/slips', async (c) => {
    const denied = await requireAdminToken(c);
    if (denied) return denied;
    const tab = (SLIP_TABS as readonly string[]).includes(c.req.query('tab') ?? '') ? (c.req.query('tab') as SlipTab) : 'review';
    const d = Number(c.req.query('days'));
    const days = d === 7 || d === 30 || d === 90 ? d : c.req.query('days') === 'all' ? null : 30;
    return c.json(await slipQueue(c.env, tab, days), 200, noStore);
  });

  app.get('/admin/slips/:id', async (c) => {
    const denied = await requireAdminToken(c);
    if (denied) return denied;
    const id = c.req.param('id');
    if (!ID_RE.test(id)) return c.json({ error: 'not_found' }, 404, noStore);
    const row = await c.env.DB.prepare(`${SELECT} WHERE o.id = ?`).bind(id).first<Row>();
    if (!row) return c.json({ error: 'not_found' }, 404, noStore);
    const notes = await c.env.DB.prepare(`SELECT id, author, body, created_at FROM admin_note WHERE user_id = ? AND ref = ? ORDER BY created_at DESC LIMIT 50`)
      .bind(row.user_id, id)
      .all<{ id: string; author: string; body: string; created_at: number }>();
    return c.json({ ...shape(row), notes: notes.results }, 200, noStore);
  });

  app.get('/admin/slips/:id/file/:kind', async (c) => {
    const denied = await requireAdminToken(c);
    if (denied) return denied;
    const id = c.req.param('id');
    const kind = c.req.param('kind') as keyof typeof FILE_COL;
    if (!ID_RE.test(id) || !(kind in FILE_COL) || !c.env.SLIP_R2) return c.json({ error: 'not_found' }, 404, noStore);
    const row = await c.env.DB.prepare(`SELECT ${FILE_COL[kind]} AS k FROM pp_order WHERE id = ?`).bind(id).first<{ k: string | null }>();
    const obj = row?.k ? await c.env.SLIP_R2.get(row.k) : null;
    if (!obj) return c.json({ error: 'not_found' }, 404, noStore);
    return new Response(obj.body, {
      headers: { 'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  });

  /**
   * Settles an order whose amount did not match. Multipart form: action, author, and (for topup /
   * refund / refund_excess) file = the slip image.
   *   topup         underpaid: the learner sent the rest; grant the plan.
   *   refund        underpaid: we paid the learner back; the order closes (reason refunded).
   *   grant         overpaid: grant the plan now; the excess is refunded later.
   *   refund_excess overpaid and granted: we paid the excess back.
   */
  app.post('/admin/slips/:id/resolve', async (c) => {
    const denied = await requireAdminToken(c);
    if (denied) return denied;
    const id = c.req.param('id');
    if (!ID_RE.test(id)) return c.json({ error: 'not_found' }, 404, noStore);
    const rawBody = await readBytesLimited(c.req.raw, SLIP_MAX_BYTES + 64_000);
    if (!rawBody.ok) return c.json({ error: rawBody.tooLarge ? 'payload_too_large' : 'invalid' }, rawBody.tooLarge ? 413 : 400, noStore);
    const contentType = c.req.header('content-type');
    let form: FormData;
    try {
      form = await new Response(rawBody.bytes, contentType ? { headers: { 'content-type': contentType } } : undefined).formData();
    } catch {
      return c.json({ error: 'invalid' }, 400, noStore);
    }
    const action = String(form.get('action') ?? '');
    const author = String(form.get('author') ?? '').trim().slice(0, 80) || 'ทีม';
    if (!['topup', 'refund', 'grant', 'refund_excess'].includes(action)) return c.json({ error: 'invalid_action' }, 400, noStore);
    const row = await c.env.DB.prepare(`SELECT * FROM pp_order WHERE id = ?`).bind(id).first<{
      id: string;
      user_id: string;
      plan: string;
      amount_thb: number;
      status: string;
      reason: string | null;
      slip_amount: number | null;
      slip_ref_hash: string | null;
      slip_key: string | null;
      refund_thb: number | null;
    }>();
    if (!row) return c.json({ error: 'not_found' }, 404, noStore);
    const slip = row.slip_amount ?? 0;
    const under = row.status === 'rejected' && row.reason === 'amount' && slip < row.amount_thb - 0.001;
    const over = row.status === 'rejected' && row.reason === 'amount' && slip > row.amount_thb + 0.001;
    const overGranted = row.status === 'paid' && slip > row.amount_thb + 0.001 && row.refund_thb === null;
    const allowed = { topup: under, refund: under, grant: over, refund_excess: overGranted }[action as 'topup'];
    if (!allowed) return c.json({ error: 'not_allowed' }, 409, noStore);

    if (action !== 'refund_excess' && row.slip_ref_hash) {
      const used = await c.env.DB.prepare(`SELECT 1 FROM used_slip WHERE trans_ref_hash = ?`).bind(row.slip_ref_hash).first();
      if (used) return c.json({ error: 'duplicate' }, 409, noStore);
    }

    let fileKey: string | null = null;
    if (action !== 'grant') {
      const file = form.get('file');
      if (!(file instanceof File) || !file.size) return c.json({ error: 'file_required' }, 400, noStore);
      if (file.size > SLIP_MAX_BYTES) return c.json({ error: 'payload_too_large' }, 413, noStore);
      if (!SLIP_TYPES.includes(file.type)) return c.json({ error: 'bad_image' }, 415, noStore);
      const fileBytes = new Uint8Array(await file.arrayBuffer());
      const detected = detectSlipImageType(fileBytes);
      if (!detected) return c.json({ error: 'bad_image' }, 415, noStore);
      if (c.env.SLIP_R2) {
        fileKey = `slips/${id}/${action}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
        await c.env.SLIP_R2.put(fileKey, fileBytes, { httpMetadata: { contentType: detected } });
      }
    }
    const now = Date.now();
    const db = c.env.DB;
    const handleUniqueErr = async (expectedStatus: string, expectedReason: string | null) => {
      await deleteSlipObject(c.env.SLIP_R2, fileKey);
      const curr = await db.prepare(`SELECT status, reason FROM pp_order WHERE id = ?`).bind(id).first<{ status: string; reason: string | null }>();
      if (curr?.status !== expectedStatus || curr?.reason !== expectedReason) return c.json({ error: 'not_allowed' }, 409, noStore);
      return c.json({ error: 'duplicate' }, 409, noStore);
    };

    let ok = false;
    if (action === 'topup' || action === 'grant') {
      const stmts: D1PreparedStatement[] = [
        db
          .prepare(
            `UPDATE pp_order SET status = 'paid', reason = NULL, paid_at = COALESCE(paid_at, ?1), slip_key = NULL, checked_at = ?1, decided_by = ?2, decided_at = ?1,
               extra_key = COALESCE(?3, extra_key), extra_thb = ?4
             WHERE id = ?5 AND status = 'rejected' AND reason = 'amount'`,
          )
          .bind(now, author, fileKey, action === 'topup' ? row.amount_thb - slip : null, id),
      ];
      if (row.slip_ref_hash) {
        stmts.push(
          db
            .prepare(
              `INSERT INTO used_slip (trans_ref_hash, created_at)
               SELECT ?1, ?2
               WHERE EXISTS (SELECT 1 FROM pp_order WHERE id = ?3 AND status = 'paid' AND slip_ref_hash = ?1)`,
            )
            .bind(row.slip_ref_hash, now, id),
        );
      }
      stmts.push(
        ...grantPassStatements(
          db,
          { id, userId: row.user_id, plan: row.plan as PassPlan, amount: row.amount_thb, paymentIntentId: null, method: 'promptpay' },
          now,
          { requirePaidOrderId: id },
        ),
      );
      try {
        const results = await db.batch(stmts);
        ok = (results[0]?.meta.changes ?? 0) === 1;
      } catch (e) {
        if (!String(e).includes('UNIQUE')) {
          await deleteSlipObject(c.env.SLIP_R2, fileKey);
          throw e;
        }
        return handleUniqueErr('rejected', 'amount');
      }
      if (ok) await deleteSlipObject(c.env.SLIP_R2, row.slip_key);
    } else if (action === 'refund') {
      const stmts: D1PreparedStatement[] = [
        db
          .prepare(
            `UPDATE pp_order SET reason = 'refunded', refund_key = ?1, refund_thb = ?2, decided_by = ?3, decided_at = ?4, checked_at = ?4, slip_key = NULL
             WHERE id = ?5 AND status = 'rejected' AND reason = 'amount'`,
          )
          .bind(fileKey, slip, author, now, id),
      ];
      if (row.slip_ref_hash) {
        stmts.push(
          db
            .prepare(
              `INSERT INTO used_slip (trans_ref_hash, created_at)
               SELECT ?1, ?2
               WHERE EXISTS (SELECT 1 FROM pp_order WHERE id = ?3 AND status = 'rejected' AND reason = 'refunded' AND slip_ref_hash = ?1)`,
            )
            .bind(row.slip_ref_hash, now, id),
        );
      }
      try {
        const results = await db.batch(stmts);
        ok = (results[0]?.meta.changes ?? 0) === 1;
      } catch (e) {
        if (!String(e).includes('UNIQUE')) {
          await deleteSlipObject(c.env.SLIP_R2, fileKey);
          throw e;
        }
        return handleUniqueErr('rejected', 'amount');
      }
      if (ok) await deleteSlipObject(c.env.SLIP_R2, row.slip_key);
    } else {
      const upd = await db
        .prepare(`UPDATE pp_order SET refund_key = ?1, refund_thb = ?2, decided_at = ?3, decided_by = COALESCE(decided_by, ?4) WHERE id = ?5 AND status = 'paid' AND refund_thb IS NULL`)
        .bind(fileKey, Math.round((slip - row.amount_thb) * 100) / 100, now, author, id)
        .run();
      ok = (upd.meta.changes ?? 0) === 1;
    }
    if (!ok) {
      await deleteSlipObject(c.env.SLIP_R2, fileKey);
      return c.json({ error: 'not_allowed' }, 409, noStore);
    }
    return c.json({ ok: true }, 200, noStore);
  });
}
