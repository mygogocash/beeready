import { type PortfolioProgress, emptyPortfolioProgress, sanitizePortfolioProgress } from '@beeready/shared';
import { useCallback, useEffect, useState } from 'react';

import { useKruMe } from './kru-hooks';
import { KRU_PORTFOLIO_PREFIX, kruWritesBlocked, onAccountDeleted, wasDeleted } from './store';

/**
 * The learner's portfolio checklist (ticks and notes). Kept in this browser only, per account (a
 * shared device keeps each account apart); the page says so. It never leaves the device.
 */
const key = (userId: string) => `${KRU_PORTFOLIO_PREFIX}${userId}`;
const legacyKey = (userId: string) => `kru-portfolio:${userId}`;

function ls(): Storage | null {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function' ? window.localStorage : null;
  } catch {
    return null;
  }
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
  }, [userId]);

  useEffect(
    () =>
      onAccountDeleted(() => {
        if (userId && wasDeleted(userId)) {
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
        if (kruWritesBlocked(userId)) return next;
        try {
          ls()?.setItem(key(userId), JSON.stringify(next));
        } catch {
          // storage full or blocked: the ticks still work for this visit
        }
        return next;
      });
    },
    [userId],
  );

  return { progress, update, ready };
}
