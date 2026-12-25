import type { PassPlan } from '@beeready/shared';

/**
 * The PromptPay payment this browser started: enough to show the same QR again after a refresh or
 * after a trip to the bank app, never the payment itself. The Worker turns `key` back into the same
 * PaymentIntent (Stripe idempotency key, kept by Stripe for at least 24 hours).
 */
export interface PendingPromptPay {
  userId: string;
  plan: PassPlan;
  price: number;
  key: string;
  at: number;
  /** When the timer under the QR ends. */
  qrUntil?: number;
}

const STORE = 'bee.promptpay.pending';
/** Under Stripe's 24 hours, so an old key never makes a second PaymentIntent by surprise. */
export const PENDING_MS = 23 * 3_600_000;

/** How long one showing of the QR lasts, the same 15 minutes as our own PromptPay orders. */
export const QR_MS = 15 * 60_000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const browserStore = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

function read<T>(store: Store | null, name: string): T | null {
  try {
    const raw = store?.getItem(name);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(store: Store | null, name: string, value: unknown) {
  try {
    store?.setItem(name, JSON.stringify(value));
  } catch {
    // Private mode or a full store: the QR still works, it just starts again after a refresh.
  }
}

/** The saved payment for this account, plan and price, or a new one (saved at once). */
export function pendingPromptPay(userId: string, plan: PassPlan, price: number, now = Date.now(), store = browserStore()): PendingPromptPay {
  const p = read<PendingPromptPay>(store, STORE);
  if (p && p.userId === userId && p.plan === plan && p.price === price && typeof p.key === 'string' && now - p.at >= 0 && now - p.at < PENDING_MS) return p;
  const fresh: PendingPromptPay = { userId, plan, price, key: crypto.randomUUID(), at: now };
  write(store, STORE, fresh);
  return fresh;
}

/**
 * When the QR on the page runs out. A refresh keeps the time left; once it is over, the next showing
 * gets a full round. Stripe gives no expiry of its own, and the payment behind the QR stays the same one,
 * so a new round can never charge twice.
 */
export function qrEndsAt(now = Date.now(), store = browserStore()): number {
  const p = read<PendingPromptPay>(store, STORE);
  if (p && typeof p.qrUntil === 'number' && p.qrUntil > now && p.qrUntil <= now + QR_MS) return p.qrUntil;
  const end = now + QR_MS;
  if (p) write(store, STORE, { ...p, qrUntil: end });
  return end;
}

export function clearPendingPromptPay(store = browserStore()) {
  try {
    store?.removeItem(STORE);
  } catch {
    // Nothing saved to clear.
  }
}
