import { type PortfolioProgress, emptyPortfolioProgress, sanitizePortfolioProgress } from '@beeready/shared';
import { useCallback, useEffect, useState } from 'react';

import { useKruMe } from '@/lib/kru-hooks';

/**
 * The learner's portfolio checklist (ticks and notes). Kept in this browser only, per account (a
 * shared device keeps each account apart); the page says so. It never leaves the device.
 */
const key = (userId: string) => `kru-portfolio:${userId}`;

function ls(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function useKruPortfolio() {
  const me = useKruMe();
  const userId = me?.user.id ?? null;
  const [progress, setProgress] = useState<PortfolioProgress>(emptyPortfolioProgress);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let next = emptyPortfolioProgress();
    try {
      const raw = ls()?.getItem(key(userId));
      if (raw) next = sanitizePortfolioProgress(JSON.parse(raw));
    } catch {
      // unreadable copy: start clean
    }
    setProgress(next);
    setReady(true);
  }, [userId]);

  const update = useCallback(
    (fn: (p: PortfolioProgress) => PortfolioProgress) => {
      if (!userId) return;
      setProgress((cur) => {
        const next = fn(cur);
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
