import {
  type PassPlan,
  type PromptPayOrder,
  type PromptPayStatus,
  SLIP_MAX_BYTES,
  type SlipReason,
  bangkokDay,
  slipBadNotice,
  slipOkNotice,
} from '@beeready/shared';
import type { Context, Hono } from 'hono';

import { logAdminAudit, requireAdminToken } from './admin-stats';
import { type BillingUser, grantPassStatements, passUntil } from './billing';
import type { Env } from './env';
import { detectSlipImageType, readBytesLimited, readJsonLimited } from './http';
import { notify } from './notices';
import { activePricing, loadSettings } from './kru/settings';

/**
 * Direct PromptPay (issue #52): the learner scans a QR for the exact amount to the company's own
 * PromptPay ID, then sends the transfer slip. A slip-check API (EasySlip) reads the slip; the
 * server checks the amount, the receiver, that the transfer came after the order, and that the
 * SHA-256 hash of the bank reference was never claimed in `used_slip` (or `pp_order.trans_ref`).
 * A match grants the pass at once. Without an API key, or when the learner asks, the order waits
 * as 'review' for the team (admin queue under `/api/admin/promptpay`).
 *
 * Slip retention (PDPA / #52):
 * - Auto-verified to `paid`: delete from `env.SLIP_R2` immediately and store `slip_key = NULL`.
 * - Re-upload on an existing order: delete the previous `slip_key` from `env.SLIP_R2` if present.
 * - Only keep the latest `slip_key` while `status` is `'review'` or `'rejected'` (so
 *   "ให้ทีมงานตรวจให้" still has the slip image).
 * - Admin `approve` / `reject`: delete from `env.SLIP_R2` and set `slip_key = NULL`.
 * - Account deletion (user-deletion.ts): best-effort delete any `slip_key` objects of the user's
 *   `pp_order` rows; never delete from `used_slip`.
 */

const QR_MS = 15 * 60_000;
/** A slip may arrive up to a day after the order (people pay, then come back later). */
const SLIP_WINDOW_MS = 24 * 3_600_000;
/** Bank clocks and ours differ a little. */
const CLOCK_SKEW_MS = 2 * 60_000;
export const SLIP_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];
const VALID_SLIP_REASONS: readonly SlipReason[] = ['amount', 'receiver', 'too_old', 'duplicate', 'unreadable', 'not_slip', 'incomplete'];
export const ID_RE = /^pp_[0-9a-f]{32}$/;

/** Lowercase hex SHA-256 digest of a bank transfer reference (stored in `used_slip`). */
export async function hashTransRef(transRef: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(transRef));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function deleteSlipObject(r2: R2Bucket | undefined, key: string | null | undefined): Promise<void> {
  if (!r2 || !key) return;
  try {
    await r2.delete(key);
  } catch (e) {
    console.warn(JSON.stringify({ event: 'slip_delete_failed', error: String(e) }));
  }
}

export function promptpayEnabled(env: Env): boolean {
  return env.PAYMENTS_OPEN === 'yes' && !!env.PROMPTPAY_ID && /^\d{10}$|^\d{13}$/.test(env.PROMPTPAY_ID.replace(/\D/g, ''));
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

export async function qrSvg(payload: string): Promise<string> {
  const { default: qrcode } = await import('qrcode-generator');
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
  /** Receiver display names returned by EasySlip (Thai and/or English). */
  receiverNames?: string[];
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
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  type EasySlipJson = {
    status?: number;
    message?: string;
    data?: {
      transRef?: string;
      date?: string;
      amount?: { amount?: number };
      receiver?: {
        account?: {
          name?: { th?: string; en?: string };
          bank?: { account?: string };
          proxy?: { account?: string };
        };
      };
    };
  };
  let json: EasySlipJson | null = null;
  try {
    json = (await res.json()) as EasySlipJson | null;
  } catch (err) {
    if (err && typeof err === 'object' && 'name' in err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      return { ok: false, reason: 'unavailable' };
    }
    json = null;
  }
  if (res.status >= 500 || res.status === 401 || res.status === 403) return { ok: false, reason: 'unavailable' };
  const d = json?.data;
  if (!res.ok || !d?.transRef || typeof d.amount?.amount !== 'number' || !d.date) return { ok: false, reason: 'unreadable' };
  const paidAt = Date.parse(d.date);
  if (!Number.isFinite(paidAt)) return { ok: false, reason: 'unreadable' };
  const receiver = [d.receiver?.account?.proxy?.account, d.receiver?.account?.bank?.account].filter((x): x is string => typeof x === 'string');
  const receiverNames = [d.receiver?.account?.name?.th, d.receiver?.account?.name?.en]
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean);
  return { ok: true, slip: { transRef: d.transRef, amount: d.amount.amount, paidAt, receiver, receiverNames } };
}

export const SLIP_CSP = "default-src 'none'; sandbox; frame-ancestors 'none'";

export function safeSlipKey(key: string | null | undefined): string | null {
  return key && key.startsWith('slips/') && !key.includes('..') && !key.includes('\\') ? key : null;
}

export function slipResponse(obj: R2ObjectBody): Response {
  const rawType = (obj.httpMetadata?.contentType ?? '').split(';')[0]!.trim().toLowerCase();
  const contentType = SLIP_TYPES.includes(rawType) ? rawType : 'application/octet-stream';
  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': SLIP_CSP,
    },
  });
}

function promptpayTargets(promptpayId: string): string[] {
  const digits = promptpayId.replace(/\D/g, '');
  if (digits.length === 10 && digits.startsWith('0')) {
    const local = digits.slice(1);
    return [digits, `66${local}`, `0066${local}`];
  }
  return digits.length >= 4 ? [digits] : [];
}

function matchesPromptPayTarget(raw: string, targets: string[]): boolean {
  const compact = raw.trim().replace(/[\s\-().]/g, '').replace(/^\+/, '');
  if (!compact || /[^0-9xX*•●]/.test(compact)) return false;
  // Require the trailing 4 characters to be literal digits so masked suffixes (e.g. 081-5678-xxxx) cannot spoof a match.
  if (compact.length < 4 || !/^\d{4}$/.test(compact.slice(-4))) return false;
  for (const target of targets) {
    if (compact.length > target.length) continue;
    const aligned = target.slice(target.length - compact.length);
    let ok = true;
    for (let i = 0; i < compact.length; i++) {
      const ch = compact[i]!;
      if (ch >= '0' && ch <= '9' && ch !== aligned[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

/** The receiver's printed account must align with our PromptPay ID and end with the same unmasked last 4 digits. */
function receiverMatches(env: Env, receiver: string[]): boolean | null {
  if (receiver.length === 0) return null;
  const targets = promptpayTargets(env.PROMPTPAY_ID ?? '');
  if (targets.length === 0) return null;
  return receiver.some((r) => matchesPromptPayTarget(r, targets));
}

function normalizeName(s: string): string {
  return s.normalize('NFC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function nameHasToken(name: string, token: string): boolean {
  const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escapeRe(token)}(?![\\p{L}\\p{M}\\p{N}])`, 'u');
  return re.test(name);
}

/** Fails closed to 'review' (null) when PROMPTPAY_RECEIVER_NAME is unset or slip carries no names. */
function receiverNameMatches(env: Env, receiverNames: readonly string[] | undefined): boolean | null {
  const configured = (env.PROMPTPAY_RECEIVER_NAME ?? '')
    .split('|')
    .map(normalizeName)
    .filter(Boolean);
  if (configured.length === 0) return null;
  const names = (receiverNames ?? []).map(normalizeName).filter(Boolean);
  if (names.length === 0) return null;
  return names.some((n) => configured.some((tok) => nameHasToken(n, tok)));
}

export function checkSlip(env: Env, order: { amount_thb: number; created_at: number }, slip: SlipRead): SlipReason | 'review' | null {
  const rec = receiverMatches(env, slip.receiver);
  if (rec === false) return 'receiver';
  const recName = receiverNameMatches(env, slip.receiverNames);
  if (recName === false) return 'receiver';
  if (slip.paidAt < order.created_at - CLOCK_SKEW_MS) return 'too_old';
  if (rec === null || recName === null) return 'review';
  if (Math.abs(slip.amount - order.amount_thb) > 0.001) return 'amount';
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
  slip_ref_hash: string | null;
  slip_key: string | null;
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

/** A learner must have picked a username before paying, so the team can find their slip (LINE and phone sign-ins have no email). */
export async function hasUsername(db: D1Database, userId: string): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 AS ok FROM kru_username WHERE user_id = ?1').bind(userId).first());
}

function waitUntil(c: Context<any>, promise: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(promise);
  } catch {
    // No ExecutionContext in standalone Hono app.fetch() tests.
  }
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
    if (!(await hasUsername(c.env.DB, user.id))) return c.json({ error: 'username_required' }, 409, noStore);
    if (await limited(c, user.id)) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const parsed = await readJsonLimited<{ plan?: unknown }>(c.req.raw, 4096);
    const plan = parsed.ok ? parsed.data?.plan : null;
    if (plan !== 'month' && plan !== 'year') return c.json({ error: 'invalid_plan' }, 400, noStore);
    await loadSettings(c.env.DB);
    const amount = plan === 'year' ? activePricing().year : activePricing().month;
    const now = Date.now();
    const id = `pp_${crypto.randomUUID().replace(/-/g, '')}`;
    const qrExpiresAt = now + QR_MS;
    await c.env.DB.prepare('INSERT INTO pp_order (id, user_id, plan, amount_thb, created_at, qr_expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, user.id, plan, amount, now, qrExpiresAt)
      .run();
    const row: OrderRow = {
      id,
      user_id: user.id,
      plan,
      amount_thb: amount,
      created_at: now,
      qr_expires_at: qrExpiresAt,
      status: 'open',
      reason: null,
      slip_amount: null,
      trans_ref: null,
      slip_ref_hash: null,
      slip_key: null,
      paid_at: null,
    };
    return c.json({ ...(await view(c.env, row)), qrSvg: await qrSvg(promptpayPayload(c.env.PROMPTPAY_ID!, amount)) }, 200, noStore);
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
    // Refunded by the team: the order is closed; a new purchase starts a new order.
    if (row.reason === 'refunded') return c.json({ error: 'order_closed' }, 409, noStore);
    const now = Date.now();
    if (now > row.created_at + SLIP_WINDOW_MS) return c.json({ error: 'order_expired' }, 410, noStore);
    const type = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!SLIP_TYPES.includes(type)) return c.json({ error: 'bad_image' }, 415, noStore);
    const bodyRead = await readBytesLimited(c.req.raw, SLIP_MAX_BYTES);
    if (!bodyRead.ok) return c.json({ error: bodyRead.tooLarge ? 'payload_too_large' : 'bad_image' }, bodyRead.tooLarge ? 413 : 400, noStore);
    if (bodyRead.bytes.byteLength === 0) return c.json({ error: 'bad_image' }, 400, noStore);
    const detected = detectSlipImageType(bodyRead.bytes);
    if (!detected) return c.json({ error: 'bad_image' }, 415, noStore);

    const prevSlipKey = row.slip_key;
    const slipKey = `slips/${row.id}/${now}-${crypto.randomUUID().slice(0, 8)}`;

    const imageBuffer = (
      bodyRead.bytes.byteOffset === 0 && bodyRead.bytes.byteLength === bodyRead.bytes.buffer.byteLength
        ? bodyRead.bytes.buffer
        : bodyRead.bytes.buffer.slice(bodyRead.bytes.byteOffset, bodyRead.bytes.byteOffset + bodyRead.bytes.byteLength)
    ) as ArrayBuffer;
    const read = await slipVerifier.read(c.env, imageBuffer, detected);
    let status: PromptPayStatus;
    let reason: SlipReason | null = null;
    let slipAmount: number | null = null;
    let transRef: string | null = null;
    let slipRefHash: string | null = null;
    let paidAt: number | null = null;
    let autoApproved = false;
    if (!read.ok) {
      // No slip API (or it is down): the team checks it; an unreadable picture can be sent again.
      status = read.reason === 'unavailable' ? 'review' : 'rejected';
      reason = read.reason === 'unreadable' ? 'unreadable' : null;
    } else {
      const s = read.slip;
      slipAmount = s.amount;
      paidAt = s.paidAt;
      slipRefHash = await hashTransRef(s.transRef);
      const [usedRes, orderRes, hashRes] = await c.env.DB.batch([
        c.env.DB.prepare('SELECT trans_ref_hash FROM used_slip WHERE trans_ref_hash = ?').bind(slipRefHash),
        c.env.DB.prepare('SELECT id FROM pp_order WHERE trans_ref = ? AND id != ?').bind(s.transRef, row.id),
        c.env.DB.prepare(
          `SELECT id FROM pp_order
           WHERE slip_ref_hash = ? AND id != ?
             AND (status IN ('paid', 'review') OR (status = 'rejected' AND reason = 'amount'))`,
        ).bind(slipRefHash, row.id),
      ]);
      const isDuplicate = Boolean(usedRes?.results[0]) || Boolean(orderRes?.results[0]) || Boolean(hashRes?.results[0]);
      const check = isDuplicate ? 'duplicate' : checkSlip(c.env, row, s);
      if (check === null) {
        status = 'paid';
        transRef = s.transRef;
        autoApproved = true;
      } else if (check === 'review') {
        status = 'review';
        transRef = s.transRef;
      } else {
        status = 'rejected';
        reason = check;
      }
    }

    const nextSlipKey = status === 'paid' ? null : c.env.SLIP_R2 ? slipKey : null;
    let uploadedSlipKey: string | null = null;
    if (nextSlipKey !== null && c.env.SLIP_R2) {
      await c.env.SLIP_R2.put(nextSlipKey, bodyRead.bytes, { httpMetadata: { contentType: detected } });
      uploadedSlipKey = nextSlipKey;
    }
    let casLost = false;
    const markDuplicateFallback = async () => {
      const dupUpd = await c.env.DB.prepare(
        `UPDATE pp_order SET status = 'rejected', reason = 'duplicate', trans_ref = NULL, slip_ref_hash = ?, slip_key = ?, checked_at = ?
         WHERE id = ? AND status IN ('open', 'rejected') AND slip_key IS ?`,
      )
        .bind(slipRefHash, uploadedSlipKey, now, row.id, prevSlipKey)
        .run();
      if ((dupUpd.meta.changes ?? 0) === 0) casLost = true;
    };
    try {
      if (autoApproved && slipRefHash) {
        // One atomic D1 batch so a slip hash can never be burned without marking the order paid and granting the pass.
        const [upd] = await c.env.DB.batch([
          c.env.DB.prepare(
            `UPDATE pp_order SET status = 'paid', reason = NULL, slip_amount = ?1, trans_ref = ?2, slip_ref_hash = ?3, slip_key = NULL, paid_at = ?4, checked_at = ?5
             WHERE id = ?6 AND status IN ('open', 'rejected') AND slip_key IS ?7`,
          ).bind(slipAmount, transRef, slipRefHash, paidAt, now, row.id, prevSlipKey),
          c.env.DB.prepare(
            `INSERT INTO used_slip (trans_ref_hash, created_at)
             SELECT ?1, ?2
             WHERE EXISTS (SELECT 1 FROM pp_order WHERE id = ?3 AND status = 'paid' AND slip_ref_hash = ?1)`,
          ).bind(slipRefHash, now, row.id),
          ...grantPassStatements(
            c.env.DB,
            { id: row.id, userId: user.id, plan: row.plan as PassPlan, amount: row.amount_thb, paymentIntentId: null, method: 'promptpay' },
            now,
            { requirePaidOrderId: row.id },
          ),
        ]);
        if ((upd?.meta.changes ?? 0) === 1) {
          console.log(JSON.stringify({ event: 'promptpay_paid', outcome: 'granted' }));
        } else {
          casLost = true;
        }
      } else {
        const upd = await c.env.DB.prepare(
          `UPDATE pp_order SET status = ?, reason = ?, slip_amount = ?, trans_ref = ?, slip_ref_hash = ?, slip_key = ?, paid_at = ?, checked_at = ?
           WHERE id = ? AND status IN ('open', 'rejected') AND slip_key IS ?`,
        )
          .bind(status, reason, slipAmount, transRef, slipRefHash, nextSlipKey, paidAt, now, row.id, prevSlipKey)
          .run();
        if ((upd.meta.changes ?? 0) === 0) casLost = true;
      }
    } catch (e) {
      // Unique constraint on trans_ref or used_slip.trans_ref_hash rolls back the whole batch.
      if (!String(e).includes('UNIQUE')) {
        await deleteSlipObject(c.env.SLIP_R2, uploadedSlipKey);
        throw e;
      }
      await markDuplicateFallback();
    }
    const after = (await orderFor(c.env, row.id, user.id))!;
    // PDPA retention: keep only the active slip_key while in 'review' or 'rejected'; delete previous, orphan, and auto-paid slips.
    if (c.env.SLIP_R2) {
      const deletes: Promise<void>[] = [];
      if (prevSlipKey && prevSlipKey !== after.slip_key) deletes.push(deleteSlipObject(c.env.SLIP_R2, prevSlipKey));
      if (uploadedSlipKey && uploadedSlipKey !== after.slip_key) deletes.push(deleteSlipObject(c.env.SLIP_R2, uploadedSlipKey));
      if (deletes.length > 0) waitUntil(c, Promise.all(deletes));
    }
    if (casLost && after.status !== 'paid' && after.status !== 'review') {
      return c.json({ error: 'try_again' }, 409, noStore);
    }
    return c.json(await view(c.env, after), 200, noStore);
  });

  // "ให้ทีมงานตรวจให้": the learner asks the team to check a rejected slip by hand.
  app.post('/billing/promptpay/:id/review', async (c) => {
    if (!promptpayEnabled(c.env)) return off(c);
    const user = await signedIn(c);
    if (!user) return c.json({ error: 'unauthorized' }, 401, noStore);
    if (await limited(c, user.id)) return c.json({ error: 'too_many_requests' }, 429, { ...noStore, 'Retry-After': '60' });
    const row = await orderFor(c.env, c.req.param('id'), user.id);
    if (!row) return c.json({ error: 'not_found' }, 404, noStore);
    if (row.status === 'paid' || row.status === 'review') return c.json(await view(c.env, row), 200, noStore);
    if (row.status === 'rejected' && row.reason === 'refunded') return c.json({ error: 'order_closed' }, 409, noStore);
    if (row.status === 'rejected' && (row.reason === 'amount' || row.reason === 'duplicate')) {
      return c.json({ error: 'review_not_allowed' }, 409, noStore);
    }
    const now = Date.now();
    if (now > row.created_at + SLIP_WINDOW_MS) return c.json({ error: 'order_expired' }, 410, noStore);
    if (row.slip_key === null && (row.status === 'open' || !!c.env.SLIP_R2)) {
      return c.json({ error: 'slip_required' }, 400, noStore);
    }
    const requireSlipForRejected = c.env.SLIP_R2 ? 1 : 0;
    const upd = await c.env.DB.prepare(
      `UPDATE pp_order SET status = 'review'
       WHERE id = ?1
         AND created_at >= ?2
         AND (
           (status = 'open' AND slip_key IS NOT NULL)
           OR (status = 'rejected' AND (?3 = 0 OR slip_key IS NOT NULL) AND COALESCE(reason, '') NOT IN ('amount', 'duplicate', 'refunded'))
         )`,
    )
      .bind(row.id, now - SLIP_WINDOW_MS, requireSlipForRejected)
      .run();
    const after = (await orderFor(c.env, row.id, user.id))!;
    if ((upd.meta.changes ?? 0) === 0 && after.status !== 'paid' && after.status !== 'review') {
      return c.json({ error: 'review_not_allowed' }, 409, noStore);
    }
    return c.json(await view(c.env, after), 200, noStore);
  });

  // ---------- Admin slip review queue (Bearer ADMIN_SLIPS_TOKEN or SETTINGS_WRITE_TOKEN; 404 without it) ----------

  app.get('/admin/promptpay', async (c) => {
    const denied = await requireAdminToken(c, 'slips');
    if (denied) return denied;
    const { results } = await c.env.DB.prepare(
      `SELECT o.id, o.user_id, u.email, o.plan, o.amount_thb, o.slip_amount, o.reason, o.slip_key, o.created_at, o.checked_at
       FROM pp_order o
       LEFT JOIN user u ON u.id = o.user_id
       WHERE o.status = 'review'
       ORDER BY o.created_at ASC
       LIMIT 100`,
    ).all<{
      id: string;
      user_id: string;
      email: string | null;
      plan: string;
      amount_thb: number;
      slip_amount: number | null;
      reason: string | null;
      slip_key: string | null;
      created_at: number;
      checked_at: number | null;
    }>();
    logAdminAudit(c, 'promptpay.list', { count: results.length });
    return c.json(
      {
        orders: results.map((r) => ({
          id: r.id,
          userId: r.user_id,
          email: r.email,
          plan: r.plan,
          amountThb: r.amount_thb,
          slipAmount: r.slip_amount,
          reason: r.reason,
          hasSlip: Boolean(r.slip_key),
          createdAt: r.created_at,
          checkedAt: r.checked_at,
        })),
      },
      200,
      noStore,
    );
  });

  app.get('/admin/promptpay/:id/slip', async (c) => {
    const denied = await requireAdminToken(c, 'slips');
    if (denied) return denied;
    const id = c.req.param('id');
    if (!ID_RE.test(id) || !c.env.SLIP_R2) return c.json({ error: 'not_found' }, 404, noStore);
    const row = await c.env.DB.prepare('SELECT slip_key FROM pp_order WHERE id = ?').bind(id).first<{ slip_key: string | null }>();
    const key = safeSlipKey(row?.slip_key);
    if (!key) return c.json({ error: 'not_found' }, 404, noStore);
    const obj = await c.env.SLIP_R2.get(key);
    if (!obj) return c.json({ error: 'not_found' }, 404, noStore);
    logAdminAudit(c, 'promptpay.slip_view', { orderId: id });
    return slipResponse(obj);
  });

  app.post('/admin/promptpay/:id/decide', async (c) => {
    const denied = await requireAdminToken(c, 'slips');
    if (denied) return denied;
    const id = c.req.param('id');
    if (!ID_RE.test(id)) return c.json({ error: 'not_found' }, 404, noStore);
    const parsed = await readJsonLimited<{ action?: unknown; reason?: unknown; author?: unknown; transRef?: unknown }>(c.req.raw, 4096);
    if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid' }, parsed.tooLarge ? 413 : 400, noStore);
    const action = parsed.data?.action;
    if (action !== 'approve' && action !== 'reject') return c.json({ error: 'invalid_action' }, 400, noStore);

    const row = await c.env.DB.prepare('SELECT * FROM pp_order WHERE id = ?').bind(id).first<OrderRow>();
    if (!row) return c.json({ error: 'not_found' }, 404, noStore);
    if (row.status !== 'review') return c.json({ error: 'not_in_review' }, 409, noStore);

    const now = Date.now();
    const author = typeof parsed.data?.author === 'string' && parsed.data.author.trim() ? parsed.data.author.trim().slice(0, 80) : 'ทีม';
    if (action === 'approve') {
      let suppliedRef: string | null = null;
      if (parsed.data?.transRef !== undefined && parsed.data?.transRef !== null) {
        if (typeof parsed.data.transRef !== 'string') return c.json({ error: 'invalid_trans_ref' }, 400, noStore);
        const trimmed = parsed.data.transRef.trim();
        if (trimmed.length > 0) {
          if (trimmed.length > 128) return c.json({ error: 'invalid_trans_ref' }, 400, noStore);
          suppliedRef = trimmed;
        }
      }
      const existingRefHash = row.slip_ref_hash ?? (row.trans_ref ? await hashTransRef(row.trans_ref) : null);
      const refHash = existingRefHash ?? (suppliedRef ? await hashTransRef(suppliedRef) : null);
      const nextTransRef = row.trans_ref ?? (existingRefHash ? null : suppliedRef);
      if (refHash) {
        const [used, otherOrder] = await c.env.DB.batch([
          c.env.DB.prepare('SELECT 1 FROM used_slip WHERE trans_ref_hash = ?').bind(refHash),
          c.env.DB.prepare(
            `SELECT id FROM pp_order
             WHERE id != ?1
               AND (
                 (?2 IS NOT NULL AND trans_ref = ?2)
                 OR (slip_ref_hash = ?3 AND (status IN ('paid', 'review') OR (status = 'rejected' AND reason = 'amount')))
               )`,
          ).bind(row.id, nextTransRef, refHash),
        ]);
        if (used?.results[0] || otherOrder?.results[0]) {
          const rej = await c.env.DB.prepare(
            `UPDATE pp_order SET status = 'rejected', reason = 'duplicate', slip_key = NULL, checked_at = ? WHERE id = ? AND status = 'review'`,
          )
            .bind(now, row.id)
            .run();
          if ((rej.meta.changes ?? 0) === 0) return c.json({ error: 'not_in_review' }, 409, noStore);
          logAdminAudit(c, 'promptpay.decide', { orderId: row.id, decision: 'reject', reason: 'duplicate' });
          waitUntil(c, deleteSlipObject(c.env.SLIP_R2, row.slip_key));
          return c.json({ error: 'duplicate_slip' }, 409, noStore);
        }
      }
      const stmts: D1PreparedStatement[] = [
        c.env.DB.prepare(
          `UPDATE pp_order SET status = 'paid', reason = NULL, paid_at = COALESCE(paid_at, ?1), slip_key = NULL, trans_ref = COALESCE(trans_ref, ?2), slip_ref_hash = COALESCE(?3, slip_ref_hash), checked_at = ?1, decided_by = ?4, decided_at = ?1
           WHERE id = ?5 AND status = 'review'`,
        ).bind(now, nextTransRef, refHash, author, row.id),
      ];
      if (refHash) {
        stmts.push(
          c.env.DB.prepare(
            `INSERT INTO used_slip (trans_ref_hash, created_at)
             SELECT ?1, ?2
             WHERE EXISTS (SELECT 1 FROM pp_order WHERE id = ?3 AND status = 'paid' AND slip_ref_hash = ?1)`,
          ).bind(refHash, now, row.id),
        );
      }
      stmts.push(
        ...grantPassStatements(
          c.env.DB,
          { id: row.id, userId: row.user_id, plan: row.plan as PassPlan, amount: row.amount_thb, paymentIntentId: null, method: 'promptpay' },
          now,
          { requirePaidOrderId: row.id },
        ),
      );
      let updChanges = 0;
      try {
        const results = await c.env.DB.batch(stmts);
        updChanges = results[0]?.meta.changes ?? 0;
      } catch (e) {
        if (!String(e).includes('UNIQUE')) throw e;
        const curr = await c.env.DB.prepare('SELECT status FROM pp_order WHERE id = ?').bind(row.id).first<{ status: string }>();
        if (curr?.status !== 'review') return c.json({ error: 'not_in_review' }, 409, noStore);
        const rej = await c.env.DB.prepare(
          `UPDATE pp_order SET status = 'rejected', reason = 'duplicate', slip_key = NULL, checked_at = ? WHERE id = ? AND status = 'review'`,
        )
          .bind(now, row.id)
          .run();
        if ((rej.meta.changes ?? 0) === 0) return c.json({ error: 'not_in_review' }, 409, noStore);
        logAdminAudit(c, 'promptpay.decide', { orderId: row.id, decision: 'reject', reason: 'duplicate' });
        waitUntil(c, deleteSlipObject(c.env.SLIP_R2, row.slip_key));
        return c.json({ error: 'duplicate_slip' }, 409, noStore);
      }
      if (updChanges === 0) return c.json({ error: 'not_in_review' }, 409, noStore);
      console.log(JSON.stringify({ event: 'promptpay_admin_approved', outcome: 'granted' }));
      logAdminAudit(c, 'promptpay.decide', { orderId: row.id, decision: 'approve' });
      waitUntil(
        c,
        Promise.all([
          deleteSlipObject(c.env.SLIP_R2, row.slip_key),
          // The learner waited for the team: tell them (inbox, push, LINE, email). Never fails the decision.
          (async () => {
            const until = await passUntil(c.env, row.user_id).catch(() => null);
            await notify(c.env, row.user_id, slipOkNotice(row.plan, row.amount_thb, until ? bangkokDay(until) : null, row.id), { dedupe: `slip:${row.id}:paid`, now }).catch((e: unknown) =>
              console.warn(JSON.stringify({ event: 'notice_failed', kind: 'slip', error: String(e).slice(0, 120) })),
            );
          })(),
        ]),
      );
      return c.json({ ok: true, status: 'paid' }, 200, noStore);
    }

    const rawReason = parsed.data?.reason;
    let reason: SlipReason = 'unreadable';
    if (rawReason !== undefined && rawReason !== null) {
      if (typeof rawReason !== 'string' || !(VALID_SLIP_REASONS as readonly string[]).includes(rawReason)) {
        return c.json({ error: 'invalid_reason' }, 400, noStore);
      }
      reason = rawReason as SlipReason;
    }
    const upd = await c.env.DB.prepare(
      `UPDATE pp_order SET status = 'rejected', reason = ?, slip_key = NULL, checked_at = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'review'`,
    )
      .bind(reason, now, author, now, row.id)
      .run();
    if ((upd.meta.changes ?? 0) === 0) return c.json({ error: 'not_in_review' }, 409, noStore);
    logAdminAudit(c, 'promptpay.decide', { orderId: row.id, decision: 'reject', reason });
    waitUntil(
      c,
      Promise.all([
        deleteSlipObject(c.env.SLIP_R2, row.slip_key),
        notify(c.env, row.user_id, slipBadNotice(reason, row.amount_thb), { dedupe: `slip:${row.id}:rejected:${now}`, now }).catch((e: unknown) =>
          console.warn(JSON.stringify({ event: 'notice_failed', kind: 'slip', error: String(e).slice(0, 120) })),
        ),
      ]),
    );
    return c.json({ ok: true, status: 'rejected', reason }, 200, noStore);
  });
}
