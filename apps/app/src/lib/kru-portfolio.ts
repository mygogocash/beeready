import { type PortfolioProgress, emptyPortfolioProgress, sanitizePortfolioProgress } from '@beeready/shared/kru/portfolio';
import { useCallback, useEffect, useState } from 'react';

import { useKruMe } from './kru-hooks';
import { KRU_PORTFOLIO_PREFIX, kruWritesBlocked, onAccountDeleted, wasDeleted } from './store';

/**
 * The learner's portfolio checklist (ticks and notes). Kept in this browser only, per account (a
 * shared device keeps each account apart); the page says so. It never leaves the device.
 */
const key = (userId: string) => `${KRU_PORTFOLIO_PREFIX}${userId}`;
const legacyKey = (userId: string) => `kru-portfolio:${userId}`;
const FLUSH_DEBOUNCE_MS = 300;
const pendingWrites = new Map<string, { timer: ReturnType<typeof setTimeout>; value: PortfolioProgress }>();

function ls(): Storage | null {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function writeNow(userId: string, value: PortfolioProgress): void {
  if (kruWritesBlocked(userId)) return;
  try {
    ls()?.setItem(key(userId), JSON.stringify(value));
  } catch {
    // storage full or blocked: the ticks still work for this visit
  }
}

function cancelPendingWrite(userId: string): void {
  const entry = pendingWrites.get(userId);
  if (!entry) return;
  clearTimeout(entry.timer);
  pendingWrites.delete(userId);
}

/** Synchronously flushes any debounced portfolio draft write (for `userId`, or all pending drafts). */
export function flushPortfolioDraft(userId?: string): void {
  if (userId !== undefined) {
    const entry = pendingWrites.get(userId);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingWrites.delete(userId);
    writeNow(userId, entry.value);
    return;
  }
  const entries = [...pendingWrites.entries()];
  pendingWrites.clear();
  for (const [uid, entry] of entries) {
    clearTimeout(entry.timer);
    writeNow(uid, entry.value);
  }
}

function scheduleWrite(userId: string, value: PortfolioProgress): void {
  if (kruWritesBlocked(userId)) return;
  const prev = pendingWrites.get(userId);
  if (prev) clearTimeout(prev.timer);
  const timer = setTimeout(() => {
    pendingWrites.delete(userId);
    writeNow(userId, value);
  }, FLUSH_DEBOUNCE_MS);
  pendingWrites.set(userId, { timer, value });
}

export function useKruPortfolio(explicitUserId?: string | null) {
  const me = useKruMe(explicitUserId !== undefined ? { redirect: false, requireProfile: false } : undefined);
  const userId = explicitUserId !== undefined ? explicitUserId : (me?.user.id ?? null);
  const [progress, setProgress] = useState<PortfolioProgress>(emptyPortfolioProgress);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!userId) {
      setProgress(emptyPortfolioProgress());
      setReady(false);
      return;
    }
    const pending = pendingWrites.get(userId);
    if (pending) {
      setProgress(pending.value);
      setReady(true);
      return () => flushPortfolioDraft(userId);
    }
    let next = emptyPortfolioProgress();
    const storage = ls();
    try {
      const raw = storage?.getItem(key(userId));
      const oldRaw = storage?.getItem(legacyKey(userId));
      if (raw) {
        next = sanitizePortfolioProgress(JSON.parse(raw));
        if (oldRaw !== null && oldRaw !== undefined) storage?.removeItem(legacyKey(userId));
      } else if (oldRaw) {
        next = sanitizePortfolioProgress(JSON.parse(oldRaw));
        if (!kruWritesBlocked(userId)) storage?.setItem(key(userId), JSON.stringify(next));
        storage?.removeItem(legacyKey(userId));
      }
    } catch {
      // unreadable copy: start clean
    }
    setProgress(next);
    setReady(true);
    return () => flushPortfolioDraft(userId);
  }, [userId]);

  useEffect(
    () =>
      onAccountDeleted(() => {
        if (userId && wasDeleted(userId)) {
          cancelPendingWrite(userId);
          setProgress(emptyPortfolioProgress());
          setReady(false);
        }
      }),
    [userId],
  );

  const update = useCallback(
    (fn: (p: PortfolioProgress) => PortfolioProgress) => {
      if (!userId) return;
      setProgress((cur) => {
        const next = fn(cur);
        scheduleWrite(userId, next);
        return next;
      });
    },
    [userId],
  );

  return { progress, update, ready };
}
