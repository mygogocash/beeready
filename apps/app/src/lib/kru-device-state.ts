import type { PosthogConfig } from '@beeready/shared';

import { api } from './api';
import { randomHex } from './random-hex';

/**
 * Device-only state for ครูผู้ช่วย pages: per-user key prefixes, deletion receipts/marks,
 * write-blocking listeners, and unsaved attempt copies. Extracted from store.ts so /kru/*
 * modules do not have to pull the legacy ก.พ. sync store just to guard device writes.
 */

export function deviceStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readJsonFromStorage<T>(ls: Storage, key: string): T | null {
  try {
    const raw = ls.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Where the lesson handwriting of the ครูผู้ช่วย pages is kept (components/kru/ink.web.tsx). */
export const KRU_INK_PREFIX = 'bee.kru-ink.';
/** Test answers not yet confirmed by the server, per learner and attempt (see kru/attempt.tsx). */
export const KRU_UNSAVED_PREFIX = 'bee.kru-unsaved.';
/** Portfolio checklist ticks and notes, kept per learner on this device (see lib/kru-portfolio.ts). */
export const KRU_PORTFOLIO_PREFIX = 'bee.kru-portfolio.';
/** Legacy portfolio key format (migrated and removed by lib/kru-portfolio.ts). */
export const LEGACY_KRU_PORTFOLIO_PREFIX = 'kru-portfolio:';
/** Device-only ครูผู้ช่วย data kept per learner: `${prefix}${userId}` or `${prefix}${userId}.…`. */
export const KRU_USER_PREFIXES = [KRU_INK_PREFIX, KRU_UNSAVED_PREFIX, KRU_PORTFOLIO_PREFIX];

export const isKruUserKey = (key: string, prefix: string, userId: string) =>
  key === `${prefix}${userId}` || key.startsWith(`${prefix}${userId}.`);

/** Per-tab ครูผู้ช่วย records in sessionStorage (`${prefix}${userId}.…`), e.g. a pending restart. */
export const KRU_SESSION_PREFIXES = ['bee.kru-restart.'];

/** Removes `userId`'s records from this tab's sessionStorage (other tabs drop theirs on their own deletion notice). */
export function removeKruSession(userId: string) {
  try {
    const ss = typeof sessionStorage === 'undefined' ? null : sessionStorage;
    if (!ss) return;
    const own = KRU_SESSION_PREFIXES.map((p) => `${p}${userId}.`);
    const keys: string[] = [];
    for (let i = 0; i < ss.length; i++) {
      const key = ss.key(i);
      if (key && own.some((o) => key.startsWith(o))) keys.push(key);
    }
    for (const key of keys) ss.removeItem(key);
  } catch {
    // storage blocked: nothing to remove
  }
}

/** Removes `userId`'s ครูผู้ช่วย handwriting, portfolio notes, and unsaved answers from this browser and keeps other learners'. */
export function removeKruInk(userId: string) {
  const ls = deviceStorage();
  if (!ls) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (key && (KRU_USER_PREFIXES.some((p) => isKruUserKey(key, p, userId)) || key === `${LEGACY_KRU_PORTFOLIO_PREFIX}${userId}`)) {
        keys.push(key);
      }
    }
    for (const key of keys) ls.removeItem(key);
  } catch {
    // storage blocked: nothing to remove
  }
  removeKruSession(userId);
}

/**
 * How long a delete request without an answer might still commit: its Worker's single D1 batch
 * ends within seconds, or is cancelled with the request. Until then a "no such deletion" answer is
 * not final, and the request ID is kept to ask again on the next sync.
 */
export const PENDING_DELETION_GRACE_MS = 5 * 60_000;

export interface PendingDeletion {
  userId: string;
  requestId: string;
  /** When the latest try was sent or ended: the grace period counts from there. */
  at: number;
}

export const LEGACY_PENDING_DELETION_KEY = 'bee.delete.pending';
export const PENDING_DELETION_PREFIX = 'bee.delete.pending.';

function readPendingDeletion(ls: Storage, key: string): PendingDeletion | null {
  const saved = readJsonFromStorage<Partial<PendingDeletion>>(ls, key);
  if (typeof saved?.userId !== 'string' || typeof saved.requestId !== 'string') return null;
  return { userId: saved.userId, requestId: saved.requestId, at: typeof saved.at === 'number' ? saved.at : 0 };
}

/** Delete requests still waiting for a definite answer, one entry per request. */
export function readPendingDeletions(): PendingDeletion[] {
  const ls = deviceStorage();
  if (!ls) return [];
  try {
    const entries = new Map<string, PendingDeletion>();
    const legacy = readPendingDeletion(ls, LEGACY_PENDING_DELETION_KEY);
    if (legacy) entries.set(legacy.requestId, legacy);
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (!key?.startsWith(PENDING_DELETION_PREFIX)) continue;
      const saved = readPendingDeletion(ls, key);
      if (saved) entries.set(saved.requestId, saved);
    }
    return [...entries.values()];
  } catch {
    return [];
  }
}

export function writePendingDeletion(saved: PendingDeletion) {
  try {
    deviceStorage()?.setItem(PENDING_DELETION_PREFIX + saved.requestId, JSON.stringify(saved));
  } catch {
    // storage blocked: retries within this page still reuse the ID via the same call's body
  }
}

/** The request ID of this account's unanswered deletion, or a new one; its time is now. */
export function pendingDeletionId(userId: string): string {
  const requestId = readPendingDeletions().find((p) => p.userId === userId)?.requestId ?? randomHex(16);
  writePendingDeletion({ userId, requestId, at: Date.now() });
  return requestId;
}

export function touchPendingDeletion(requestId: string) {
  const saved = readPendingDeletions().find((p) => p.requestId === requestId);
  if (saved) writePendingDeletion({ ...saved, at: Date.now() });
}

/** Retires one request. A negative receipt can only retire the exact observation it checked. */
export function removePendingDeletion(saved: PendingDeletion, confirmed = false) {
  const ls = deviceStorage();
  if (!ls) return;
  try {
    const key = PENDING_DELETION_PREFIX + saved.requestId;
    const current = readPendingDeletion(ls, key) ?? readPendingDeletion(ls, LEGACY_PENDING_DELETION_KEY);
    if (current?.requestId !== saved.requestId || current.userId !== saved.userId || (!confirmed && current.at !== saved.at)) return;
    ls.removeItem(key);
    if (readPendingDeletion(ls, LEGACY_PENDING_DELETION_KEY)?.requestId === saved.requestId) {
      ls.removeItem(LEGACY_PENDING_DELETION_KEY);
    }
  } catch {
    // storage blocked
  }
}

export function removePendingDeletionsOf(userId: string) {
  for (const saved of readPendingDeletions()) {
    if (saved.userId === userId) removePendingDeletion(saved, true);
  }
}

/**
 * Accounts deleted in this browser in the last 7 days, for its other open tabs: a tab still showing
 * one drops it before its next sync. Only a short fingerprint of each account ID is kept, not the ID.
 */
export const DELETED_KEY = 'bee.deleted.v1';
const DELETED_KEEP_MS = 7 * 86_400_000;

function deletedMarks(): { id: string; at: number }[] {
  const ls = deviceStorage();
  const marks = ls ? readJsonFromStorage<{ id: string; at: number }[]>(ls, DELETED_KEY) : null;
  const since = Date.now() - DELETED_KEEP_MS;
  return Array.isArray(marks) ? marks.filter((m) => typeof m?.id === 'string' && typeof m.at === 'number' && m.at > since) : [];
}

/**
 * Deletions this tab knows of, also told to the browser's other open tabs right away: with
 * storage full the stored mark below can fail, and a tab still open must stop writing anyway.
 */
const deletedHere = new Set<string>();
const deletedChannel: BroadcastChannel | null = (() => {
  try {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
    const ch = new BroadcastChannel('bee.deleted');
    ch.onmessage = (e: MessageEvent) => {
      if (typeof e.data === 'string') deletedHere.add(e.data);
      notifyDeleted();
    };
    return ch;
  } catch {
    return null;
  }
})();

/** Told whenever this browser learns of a deletion (this tab, another tab, or stored marks). */
const deletionListeners = new Set<() => void>();
function notifyDeleted() {
  for (const fn of deletionListeners) fn();
}

let kruWatching = false;
let kruSettleTimer: ReturnType<typeof setTimeout> | null = null;
const kruWriteListeners = new Set<() => void>();
function notifyKruWrites() {
  for (const fn of kruWriteListeners) fn();
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key === DELETED_KEY) notifyDeleted();
    // A deletion started in another tab: an open ครูผู้ช่วย page checks its receipt too, in case
    // that tab closes before it hears back (settleKruDeletions does nothing when none is pending).
    // A receipt removed elsewhere (settled or retired): writes held for it are re-checked; each
    // listener still asks kruWritesBlocked, so a confirmed deletion keeps blocking.
    if (kruWatching && e.key?.startsWith(PENDING_DELETION_PREFIX)) {
      if (e.newValue) settleKruDeletions();
      else notifyKruWrites();
    }
  });
}

/** For open ครูผู้ช่วย pages: call `fn` when a deletion becomes known, to drop what they show. */
export function onAccountDeleted(fn: () => void): () => void {
  deletionListeners.add(fn);
  return () => {
    deletionListeners.delete(fn);
  };
}

/** A short, one-way fingerprint (cyrb53) of an account ID: enough to recognise it, not to recover it. */
export function fingerprint(value: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < value.length; i++) {
    const ch = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export type StoreAnalyticsUser = { id: string; isAnonymous: boolean } | null;

let storeAnalyticsUser: StoreAnalyticsUser = null;
const storeAnalyticsListeners = new Set<() => void>();

/** Lets the legacy ก.พ. store push its signed-in user without pulling use-analytics/kru-hooks/expo-router. */
export function pushStoreAnalyticsUser(next: StoreAnalyticsUser): void {
  if (storeAnalyticsUser?.id === next?.id && storeAnalyticsUser?.isAnonymous === next?.isAnonymous) return;
  storeAnalyticsUser = next;
  for (const fn of storeAnalyticsListeners) fn();
}

export function getStoreAnalyticsUser(): StoreAnalyticsUser {
  return storeAnalyticsUser;
}

export function subscribeStoreAnalyticsUser(listener: () => void): () => void {
  storeAnalyticsListeners.add(listener);
  return () => {
    storeAnalyticsListeners.delete(listener);
  };
}

export type StoreAnalyticsPosthog = PosthogConfig | null | undefined;

let storeAnalyticsPosthog: StoreAnalyticsPosthog = undefined;
const storeAnalyticsPosthogListeners = new Set<() => void>();

/** Lets the legacy ก.พ. store propagate refreshed /api/features PostHog settings without coupling use-analytics to store.ts. */
export function pushStoreAnalyticsPosthog(next: StoreAnalyticsPosthog): void {
  const same =
    storeAnalyticsPosthog === next ||
    (storeAnalyticsPosthog != null &&
      next != null &&
      storeAnalyticsPosthog.key === next.key &&
      storeAnalyticsPosthog.host === next.host);
  if (same) return;
  storeAnalyticsPosthog = next;
  for (const fn of storeAnalyticsPosthogListeners) fn();
}

export function getStoreAnalyticsPosthog(): StoreAnalyticsPosthog {
  return storeAnalyticsPosthog;
}

export function subscribeStoreAnalyticsPosthog(listener: () => void): () => void {
  storeAnalyticsPosthogListeners.add(listener);
  return () => {
    storeAnalyticsPosthogListeners.delete(listener);
  };
}

export function markDeleted(userId: string) {
  const id = fingerprint(userId);
  deletedHere.add(id);
  notifyDeleted();
  try {
    deletedChannel?.postMessage(id);
  } catch {
    // no channel: the stored mark is the only signal
  }
  const marks = [...deletedMarks().filter((m) => m.id !== id), { id, at: Date.now() }].slice(-20);
  try {
    deviceStorage()?.setItem(DELETED_KEY, JSON.stringify(marks));
  } catch {
    // storage blocked: other tabs could not read it either
  }
}

/** The deletion mark of `userId` is in storage (every tab, now and after a reload, can read it). */
export function markStored(userId: string): boolean {
  const id = fingerprint(userId);
  return deletedMarks().some((m) => m.id === id);
}

/** True when this browser saw `userId`'s account deleted (any tab): its data must not be written again. */
export function wasDeleted(userId: string): boolean {
  const id = fingerprint(userId);
  return deletedHere.has(id) || deletedMarks().some((m) => m.id === id);
}

let settleHandler: (() => Promise<boolean>) | null = null;
/** Lets store.ts plug in full legacy store cleanup when store.ts is loaded. */
export function registerKruSettleHandler(fn: () => Promise<boolean>): void {
  settleHandler = fn;
}

async function settlePendingKruOnly(): Promise<void> {
  for (const saved of readPendingDeletions()) {
    const outcome = await api.deletionStatus(saved.requestId);
    if (outcome) {
      markDeleted(saved.userId);
      removeKruInk(saved.userId);
      if (!markStored(saved.userId)) markDeleted(saved.userId);
      if (markStored(saved.userId)) removePendingDeletion(saved, true);
      continue;
    }
    if (Date.now() - saved.at > PENDING_DELETION_GRACE_MS) removePendingDeletion(saved);
  }
}

/**
 * For the ครูผู้ช่วย pages, which don't run the sync loop: check the deletion receipts this browser
 * holds once, so a deletion that finished while no tab heard back still clears its device data.
 */
export function settleKruDeletions(): void {
  kruWatching = true;
  if (kruSettleTimer) return;
  if (!readPendingDeletions().length) {
    // Nothing pending (any more, e.g. another tab retired the receipt): held-back writes may go ahead.
    notifyKruWrites();
    return;
  }
  const work = settleHandler ? settleHandler() : settlePendingKruOnly();
  void work
    .catch(() => undefined)
    .finally(() => {
      // Writes held back while the outcome was unknown may go ahead now (or stay blocked for good).
      notifyKruWrites();
      // A receipt not yet final (inside the grace window) or a failed check: ask again later, so
      // the page does not stay blocked for the rest of the visit. Never starts the guest sync loop.
      if (readPendingDeletions().length && typeof setTimeout !== 'undefined') {
        kruSettleTimer = setTimeout(() => {
          kruSettleTimer = null;
          settleKruDeletions();
        }, 30_000);
      }
    });
}

/** Calls `fn` after each deletion check of the ครูผู้ช่วย pages, so held-back writes can resume. */
export function onKruWritesChange(fn: () => void): () => void {
  kruWriteListeners.add(fn);
  return () => {
    kruWriteListeners.delete(fn);
  };
}

/** ครูผู้ช่วย device writes for `userId` stop once a deletion was asked for, settled or not. */
export function kruWritesBlocked(userId: string): boolean {
  return wasDeleted(userId) || readPendingDeletions().some((p) => p.userId === userId);
}

/** For the exam screen: whether `userId` was deleted in this browser (another tab included). */
export function accountGone(userId: string): boolean {
  return wasDeleted(userId);
}

/** Answers of a test page that the server has not confirmed yet: `epoch` is the page that gave them. */
export type KruUnsaved = {
  epoch: number;
  seq: number;
  state: unknown;
  /** The saved state the page's answers build on (a takeover is accepted only from it). */
  base?: { epoch: number; seq: number };
};

/**
 * One key per page (epoch): a page only ever writes and removes its own copy, so two tabs never
 * race on one key (localStorage has no compare-and-delete), and a page's late completion can't
 * remove the copy of a page opened after it.
 */
const unsavedBase = (userId: string, attemptId: string) => `${KRU_UNSAVED_PREFIX}${userId}.${attemptId}.`;
const unsavedKey = (userId: string, attemptId: string, epoch: number) => `${unsavedBase(userId, attemptId)}${epoch}`;

function parseUnsaved(raw: string | null): KruUnsaved | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as KruUnsaved;
    return typeof v?.epoch === 'number' && typeof v.seq === 'number' && v.state && typeof v.state === 'object' ? v : null;
  } catch {
    return null;
  }
}

/** Every page copy of this attempt on this device, oldest page first. */
function unsavedCopies(userId: string, attemptId: string): KruUnsaved[] {
  const ls = deviceStorage();
  if (!ls) return [];
  const base = unsavedBase(userId, attemptId);
  const out: KruUnsaved[] = [];
  try {
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (!key?.startsWith(base)) continue;
      const v = parseUnsaved(ls.getItem(key));
      if (v && key === base + v.epoch) out.push(v);
    }
  } catch {
    // storage blocked: nothing kept
  }
  return out.sort((a, b) => a.epoch - b.epoch);
}

/** Every copy from a page before `beforeEpoch`, oldest page first (later pages belong to other tabs). */
export function readKruUnsavedAll(userId: string, attemptId: string, beforeEpoch = Infinity): KruUnsaved[] {
  return unsavedCopies(userId, attemptId).filter((v) => v.epoch < beforeEpoch);
}

/** Keeps a page's copy; false when it could not be stored (no storage, full, or writes blocked). */
export function writeKruUnsaved(userId: string, attemptId: string, value: KruUnsaved): boolean {
  if (kruWritesBlocked(userId)) return false;
  const key = unsavedKey(userId, attemptId, value.epoch);
  try {
    const ls = deviceStorage();
    if (!ls) return false;
    ls.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Storage full or blocked: the page still holds the answers and keeps saving them. An older
    // copy of this page stays: its changes carry their times, so it can't undo a later one.
    return false;
  }
}

/**
 * Forgets unsaved answers. With `upTo`, only that page's copy, and only when the server confirmed
 * it (that seq or later); `belowEpoch` drops every copy from pages before it. Without either, all.
 */
export function clearKruUnsaved(userId: string, attemptId: string, upTo?: { epoch: number; seq: number } | { belowEpoch: number }) {
  try {
    const ls = deviceStorage();
    if (!ls) return;
    if (upTo && 'epoch' in upTo) {
      const key = unsavedKey(userId, attemptId, upTo.epoch);
      const v = parseUnsaved(ls.getItem(key));
      if (v && v.seq > upTo.seq) return;
      ls.removeItem(key);
      return;
    }
    for (const v of unsavedCopies(userId, attemptId)) {
      if (!upTo || v.epoch < upTo.belowEpoch) ls.removeItem(unsavedKey(userId, attemptId, v.epoch));
    }
  } catch {
    // storage blocked: nothing was kept
  }
}
