/**
 * Slips kept as a financial record (L, 2026-12-23). Stripe confirms a PromptPay payment and the pass
 * opens by itself; the learner may then attach the transfer slip in the app. Nothing waits for it and
 * nothing is checked. Unlike the direct PromptPay slips (promptpay.ts), it is kept for the team until
 * the account is deleted.
 */
import { SLIP_MAX_BYTES } from '@beeready/shared';
import type { Context, Hono } from 'hono';

import { logAdminAudit, requireAdminToken } from './admin-stats';
import type { BillingUser } from './billing';
import { receiptNo } from './billing';
import type { Env } from './env';
import { deleteSlipObject, safeSlipKey, SLIP_TYPES, slipResponse } from './promptpay';
import { detectSlipImageType, readBytesLimited } from './http';

const noStore = { 'Cache-Control': 'private, no-store' };
const DAY = 86_400_000;
/** A Stripe PaymentIntent id, which is also the pass id of an in-app payment. */
const PI_RE = /^pi_[A-Za-z0-9_]{1,80}$/;

export function passSlipRoutes<E extends { Bindings: Env }>(
  app: Hono<E>,
  requireUser: (c: Context<E>, opts?: { fresh?: boolean }) => Promise<BillingUser | null>,
) {
  // Body: the slip image itself (Content-Type image/*), at most 2 MB. A second slip replaces the first.
  app.post('/billing/passes/:id/slip', async (c) => {
    const user = await requireUser(c, { fresh: true });
    if (!user || user.isAnonymous) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (!(await c.env.BILLING_LIMIT.limit({ key: `slip:${user.id}` })).success) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    if (!c.env.SLIP_R2) return c.json({ error: 'slips_off' }, 503, noStore);
    const id = c.req.param('id') ?? '';
    // 404 also when the webhook has not written the pass yet: the app tries again.
    const row = PI_RE.test(id) ? await c.env.DB.prepare('SELECT slip_key FROM pass WHERE id = ? AND user_id = ?').bind(id, user.id).first<{ slip_key: string | null }>() : null;
    if (!row) return c.json({ error: 'not_found' }, 404, noStore);
    const type = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!SLIP_TYPES.includes(type)) return c.json({ error: 'bad_image' }, 415, noStore);
    const read = await readBytesLimited(c.req.raw, SLIP_MAX_BYTES);
    if (!read.ok) return c.json({ error: read.tooLarge ? 'payload_too_large' : 'bad_image' }, read.tooLarge ? 413 : 400, noStore);
    if (read.bytes.byteLength === 0) return c.json({ error: 'bad_image' }, 400, noStore);
    const detected = detectSlipImageType(read.bytes);
    if (!detected) return c.json({ error: 'bad_image' }, 415, noStore);

    const now = Date.now();
    const key = `slips/${id}/${now}-${crypto.randomUUID().slice(0, 8)}`;
    await c.env.SLIP_R2.put(key, read.bytes, { httpMetadata: { contentType: detected } });
    let saved = false;
    try {
      // Only over the slip read above: of two uploads at once, one wins and the other leaves no orphan file.
      const upd = await c.env.DB.prepare('UPDATE pass SET slip_key = ?1, slip_at = ?2 WHERE id = ?3 AND user_id = ?4 AND slip_key IS ?5').bind(key, now, id, user.id, row.slip_key).run();
      saved = (upd.meta.changes ?? 0) === 1;
    } finally {
      if (!saved) await deleteSlipObject(c.env.SLIP_R2, key);
    }
    if (!saved) return c.json({ error: 'try_again' }, 409, noStore);
    if (row.slip_key) {
      const cleanup = deleteSlipObject(c.env.SLIP_R2, row.slip_key);
      try {
        c.executionCtx.waitUntil(cleanup);
      } catch {
        await cleanup;
      }
    }
    return c.json({ ok: true }, 200, noStore);
  });

  // ---------- Admin (Bearer ADMIN_SLIPS_TOKEN or SETTINGS_WRITE_TOKEN; 404 without it) ----------

  app.get('/admin/pass-slips', async (c) => {
    const denied = await requireAdminToken(c, 'slips');
    if (denied) return denied;
    const d = Number(c.req.query('days'));
    const days = d === 7 || d === 30 || d === 90 ? d : c.req.query('days') === 'all' ? null : 30;
    const since = days ? Date.now() - days * DAY : 0;
    const [count, list] = await c.env.DB.batch([
      c.env.DB.prepare('SELECT COUNT(*) AS n FROM pass WHERE slip_key IS NOT NULL AND slip_at >= ?').bind(since),
      c.env.DB.prepare(
        `SELECT p.id, p.user_id, ku.handle, u.email, pe.email AS pay_email, p.plan, p.amount_thb, p.created_at, p.slip_at, p.revoked_at, s.rowid AS seq
         FROM pass p LEFT JOIN pass_sale s ON s.id = p.id LEFT JOIN user u ON u.id = p.user_id LEFT JOIN kru_username ku ON ku.user_id = p.user_id LEFT JOIN pay_email pe ON pe.user_id = p.user_id
         WHERE p.slip_key IS NOT NULL AND p.slip_at >= ? ORDER BY p.slip_at DESC LIMIT 200`,
      ).bind(since),
    ]);
    type Row = { id: string; user_id: string; handle: string | null; email: string | null; pay_email: string | null; plan: string; amount_thb: number; created_at: number; slip_at: number; revoked_at: number | null; seq: number | null };
    const rows = (list!.results as Row[]).map((r) => ({
      id: r.id,
      userId: r.user_id,
      username: r.handle,
      email: r.email && !/\.beeready\.invalid$/i.test(r.email) ? r.email : null,
      payEmail: r.pay_email,
      receiptNo: receiptNo(r.created_at, r.seq),
      plan: r.plan,
      amount: r.amount_thb,
      paidAt: r.created_at,
      sentAt: r.slip_at,
      refunded: r.revoked_at !== null,
    }));
    logAdminAudit(c, 'pass_slips.list', { days, count: rows.length });
    return c.json(
      {
        count: (count!.results[0] as { n: number }).n,
        rows,
      },
      200,
      noStore,
    );
  });

  app.get('/admin/pass-slips/:id/file', async (c) => {
    const denied = await requireAdminToken(c, 'slips');
    if (denied) return denied;
    const id = c.req.param('id');
    if (!PI_RE.test(id) || !c.env.SLIP_R2) return c.json({ error: 'not_found' }, 404, noStore);
    const row = await c.env.DB.prepare('SELECT slip_key FROM pass WHERE id = ?').bind(id).first<{ slip_key: string | null }>();
    const key = safeSlipKey(row?.slip_key);
    const obj = key ? await c.env.SLIP_R2.get(key) : null;
    if (!obj) return c.json({ error: 'not_found' }, 404, noStore);
    logAdminAudit(c, 'pass_slips.file_view', { passId: id });
    return slipResponse(obj);
  });
}
