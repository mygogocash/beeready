import {
  type PassPlan,
  type PromptPayOrder,
  type PromptPayStatus,
  SLIP_MAX_BYTES,
  type SlipReason,
} from '@beeready/shared';
import type { Context, Hono } from 'hono';
import qrcode from 'qrcode-generator';

import { type BillingUser, grantPassRecord, passUntil } from './billing';
import type { Env } from './env';
import { readJsonLimited } from './http';
import { activePricing, loadSettings } from './kru/settings';

/**
 * Direct PromptPay (issue #52): the learner scans a QR for the exact amount to the company's own
 * PromptPay ID, then sends the transfer slip. A slip-check API (EasySlip) reads the slip; the
 * server checks the amount, the receiver, that the transfer came after the order, and that the
 * bank reference was never used before (unique index). A match grants the pass at once. Without
 * an API key, or when the learner asks, the order waits as 'review' for the team (admin queue).
 */

const QR_MS = 15 * 60_000;
/** A slip may arrive up to a day after the order (people pay, then come back later). */
const SLIP_WINDOW_MS = 24 * 3_600_000;
/** Bank clocks and ours differ a little. */
const CLOCK_SKEW_MS = 2 * 60_000;
const SLIP_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];
const ID_RE = /^pp_[0-9a-f]{32}$/;

export function promptpayEnabled(env: Env): boolean {
  return !!env.PROMPTPAY_ID && /^\d{10}$|^\d{13}$/.test(env.PROMPTPAY_ID.replace(/\D/g, ''));
}

// ---------- EMVCo PromptPay payload ----------

const tlv = (id: string, value: string) => `${id}${String(value.length).padStart(2, '0')}${value}`;

function crc16(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Thai QR (PromptPay) payload for one payment of `amount` baht to a phone number or 13-digit tax ID. */
export function promptpayPayload(id: string, amount: number): string {
  const digits = id.replace(/\D/g, '');
  const target = digits.length === 13 ? tlv('02', digits) : tlv('01', `0066${digits.replace(/^0/, '')}`.padStart(13, '0'));
  const body =
    tlv('00', '01') +
    tlv('01', '12') +
    tlv('29', tlv('00', 'A000000677010111') + target) +
    tlv('53', '764') +
    tlv('54', amount.toFixed(2)) +
    tlv('58', 'TH') +
    '6304';
  return body + crc16(body);
}

export function qrSvg(payload: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(payload);
  qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
}

// ---------- Slip check ----------

export interface SlipRead {
  transRef: string;
  amount: number;
  /** Transfer time (Unix ms). */
  paidAt: number;
  /** Receiver account / proxy as printed (often masked, e.g. xxx-xxx-5678). */
  receiver: string[];
}

export type SlipResult = { ok: true; slip: SlipRead } | { ok: false; reason: 'unreadable' | 'unavailable' };

/** Overridable in tests (the test runtime cannot reach the slip API). */
export const slipVerifier: { read: (env: Env, image: ArrayBuffer, type: string) => Promise<SlipResult> } = {
  read: easySlipRead,
};

async function easySlipRead(env: Env, image: ArrayBuffer, type: string): Promise<SlipResult> {
  if (!env.SLIP_VERIFY_KEY) return { ok: false, reason: 'unavailable' };
  const form = new FormData();
  form.append('file', new Blob([image], { type }), 'slip');
  let res: Response;
  try {
    res = await fetch('https://developer.easyslip.com/api/v1/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.SLIP_VERIFY_KEY}` },
      body: form,
    });
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  const json = (await res.json().catch(() => null)) as {
    status?: number;
    message?: string;
    data?: {
      transRef?: string;
      date?: string;
      amount?: { amount?: number };
      receiver?: { account?: { bank?: { account?: string }; proxy?: { account?: string } } };
    };
  } | null;
  if (res.status >= 500 || res.status === 401 || res.status === 403) return { ok: false, reason: 'unavailable' };
  const d = json?.data;
  if (!res.ok || !d?.transRef || typeof d.amount?.amount !== 'number' || !d.date) return { ok: false, reason: 'unreadable' };
  const paidAt = Date.parse(d.date);
  if (!Number.isFinite(paidAt)) return { ok: false, reason: 'unreadable' };
  const receiver = [d.receiver?.account?.proxy?.account, d.receiver?.account?.bank?.account].filter((x): x is string => typeof x === 'string');
  return { ok: true, slip: { transRef: d.transRef, amount: d.amount.amount, paidAt, receiver } };
}

/** The receiver's printed account must end with the same last 4 digits as our PromptPay ID. */
function receiverMatches(env: Env, receiver: string[]): boolean | null {
  if (receiver.length === 0) return null;
  const last4 = env.PROMPTPAY_ID!.replace(/\D/g, '').slice(-4);
  return receiver.some((r) => r.replace(/[^0-9]/g, '').endsWith(last4));
}

export function checkSlip(env: Env, order: { amount_thb: number; created_at: number }, slip: SlipRead): SlipReason | 'review' | null {
  if (Math.abs(slip.amount - order.amount_thb) > 0.001) return 'amount';
  const rec = receiverMatches(env, slip.receiver);
  if (rec === false) return 'receiver';
  if (slip.paidAt < order.created_at - CLOCK_SKEW_MS) return 'too_old';
  if (rec === null) return 'review';
  return null;
}

// ---------- Orders ----------

interface OrderRow {
  id: string;
  user_id: string;
  plan: string;
  amount_thb: number;
  created_at: number;
  qr_expires_at: number;
  status: PromptPayStatus;
  reason: SlipReason | null;
  slip_amount: number | null;
  trans_ref: string | null;
  paid_at: number | null;
}

async function orderFor(env: Env, id: string, userId: string): Promise<OrderRow | null> {
  if (!ID_RE.test(id)) return null;
  return env.DB.prepare('SELECT * FROM pp_order WHERE id = ? AND user_id = ?').bind(id, userId).first<OrderRow>();
}

async function view(env: Env, row: OrderRow): Promise<PromptPayOrder> {
  return {
    id: row.id,
    plan: row.plan as PassPlan,
    amount: row.amount_thb,
    qrExpiresAt: row.qr_expires_at,
    status: row.status,
    reason: row.reason,
    slipAmount: row.slip_amount,
    paidAt: row.paid_at,
    passUntil: row.status === 'paid' ? await passUntil(env, row.user_id) : null,
  };
}

export function promptpayRoutes<E extends { Bindings: Env }>(
  app: Hono<E>,
  requireUser: (c: Context<E>, opts?: { fresh?: boolean }) => Promise<BillingUser | null>,
) {
  const noStore = { 'Cache-Control': 'private, no-store' };
  const off = (c: Context<E>) => c.json({ error: 'promptpay_off' }, 503, noStore);

  const signedIn = async (c: Context<E>) => {
    const user = await requireUser(c, { fresh: true });
    return user && !user.isAnonymous ? user : null;
  };
  const limited = async (c: Context<E>, userId: string) => !(await c.env.BILLING_LIMIT.limit({ key: `pp:${userId}` })).success;

  app.post('/billing/promptpay', async (c) => {
    if (!promptpayEnabled(c.env)) return off(c);
    const user = await signedIn(c);
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (await limited(c, user.id)) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const parsed = await readJsonLimited<{ plan?: unknown }>(c.req.raw, 4096);
    const plan = parsed.ok ? parsed.data?.plan : null;
    if (plan !== 'month' && plan !== 'year') return c.json({ error: 'invalid_plan' }, 400, noStore);
    await loadSettings(c.env.DB);
    const amount = plan === 'year' ? activePricing().year : activePricing().month;
    const now = Date.now();
    const id = `pp_${crypto.randomUUID().replace(/-/g, '')}`;
    await c.env.DB.prepare('INSERT INTO pp_order (id, user_id, plan, amount_thb, created_at, qr_expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, user.id, plan, amount, now, now + QR_MS)
      .run();
    const row = (await orderFor(c.env, id, user.id))!;
    return c.json({ ...(await view(c.env, row)), qrSvg: qrSvg(promptpayPayload(c.env.PROMPTPAY_ID!, amount)) }, 200, noStore);
  });

  app.get('/billing/promptpay/:id', async (c) => {
    const user = await signedIn(c);
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    const row = await orderFor(c.env, c.req.param('id'), user.id);
    if (!row) return c.json({ error: 'not_found' }, 404, noStore);
    return c.json(await view(c.env, row), 200, noStore);
  });

  // Body: the slip image itself (Content-Type image/*), at most 2 MB.
  app.post('/billing/promptpay/:id/slip', async (c) => {
    if (!promptpayEnabled(c.env)) return off(c);
    const user = await signedIn(c);
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (await limited(c, user.id)) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const row = await orderFor(c.env, c.req.param('id'), user.id);
    if (!row) return c.json({ error: 'not_found' }, 404, noStore);
    if (row.status === 'paid' || row.status === 'review') return c.json(await view(c.env, row), 200, noStore);
    const now = Date.now();
    if (now > row.created_at + SLIP_WINDOW_MS) return c.json({ error: 'order_expired' }, 410, noStore);
    const type = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!SLIP_TYPES.includes(type)) return c.json({ error: 'bad_image' }, 415, noStore);
    const declared = Number(c.req.header('content-length') ?? '0');
    if (declared > SLIP_MAX_BYTES) return c.json({ error: 'payload_too_large' }, 413, noStore);
    const image = await c.req.arrayBuffer();
    if (image.byteLength === 0) return c.json({ error: 'bad_image' }, 400, noStore);
    if (image.byteLength > SLIP_MAX_BYTES) return c.json({ error: 'payload_too_large' }, 413, noStore);

    const slipKey = `slips/${row.id}/${now}`;
    if (c.env.SLIP_R2) await c.env.SLIP_R2.put(slipKey, image, { httpMetadata: { contentType: type } });

    const read = await slipVerifier.read(c.env, image, type);
    let status: PromptPayStatus;
    let reason: SlipReason | null = null;
    let slipAmount: number | null = null;
    let transRef: string | null = null;
    let paidAt: number | null = null;
    if (!read.ok) {
      // No slip API (or it is down): the team checks it; an unreadable picture can be sent again.
      status = read.reason === 'unavailable' ? 'review' : 'rejected';
      reason = read.reason === 'unreadable' ? 'unreadable' : null;
    } else {
      const s = read.slip;
      slipAmount = s.amount;
      paidAt = s.paidAt;
      const used = await c.env.DB.prepare('SELECT id FROM pp_order WHERE trans_ref = ?').bind(s.transRef).first<{ id: string }>();
      const check = used && used.id !== row.id ? 'duplicate' : checkSlip(c.env, row, s);
      if (check === null) {
        status = 'paid';
        transRef = s.transRef;
      } else if (check === 'review') {
        status = 'review';
        transRef = s.transRef;
      } else {
        status = 'rejected';
        reason = check;
      }
    }
    try {
      await c.env.DB.prepare(
        `UPDATE pp_order SET status = ?, reason = ?, slip_amount = ?, trans_ref = COALESCE(?, trans_ref), slip_key = ?, paid_at = ?, checked_at = ?
         WHERE id = ? AND status IN ('open', 'rejected')`,
      )
        .bind(status, reason, slipAmount, transRef, c.env.SLIP_R2 ? slipKey : null, paidAt, now, row.id)
        .run();
    } catch (e) {
      // Unique trans_ref: the same slip was just used by another order.
      if (!String(e).includes('UNIQUE')) throw e;
      await c.env.DB.prepare(`UPDATE pp_order SET status = 'rejected', reason = 'duplicate', checked_at = ? WHERE id = ?`).bind(now, row.id).run();
    }
    const after = (await orderFor(c.env, row.id, user.id))!;
    if (after.status === 'paid') {
      const outcome = await grantPassRecord(c.env, { id: after.id, userId: user.id, plan: after.plan as PassPlan, amount: after.amount_thb, paymentIntentId: null }, now);
      console.log(JSON.stringify({ event: 'promptpay_paid', outcome }));
    }
    return c.json(await view(c.env, after), 200, noStore);
  });

  // "ให้ทีมงานตรวจให้": the learner asks the team to check a rejected slip by hand.
  app.post('/billing/promptpay/:id/review', async (c) => {
    const user = await signedIn(c);
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    const row = await orderFor(c.env, c.req.param('id'), user.id);
    if (!row) return c.json({ error: 'not_found' }, 404, noStore);
    if (row.status === 'rejected' || row.status === 'open') {
      await c.env.DB.prepare(`UPDATE pp_order SET status = 'review' WHERE id = ? AND status IN ('open', 'rejected')`).bind(row.id).run();
    }
    return c.json(await view(c.env, (await orderFor(c.env, row.id, user.id))!), 200, noStore);
  });
}
