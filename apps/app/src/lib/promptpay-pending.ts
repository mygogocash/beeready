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
}

const STORE = 'bee.promptpay.pending';
const EMAIL = 'bee.promptpay.email';
/** Under Stripe's 24 hours, so an old key never makes a second PaymentIntent by surprise. */
export const PENDING_MS = 23 * 3_600_000;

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

export function clearPendingPromptPay(store = browserStore()) {
  try {
    store?.removeItem(STORE);
  } catch {
    // Nothing saved to clear.
  }
}

/** The e-mail typed for PromptPay by an account that has none, so it is asked for once per browser. */
export function savedPayEmail(userId: string, store = browserStore()): string {
  const e = read<{ userId: string; email: string }>(store, EMAIL);
  return e?.userId === userId && typeof e.email === 'string' ? e.email : '';
}

export function savePayEmail(userId: string, email: string, store = browserStore()) {
  write(store, EMAIL, { userId, email });
}
