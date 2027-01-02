import { type PortfolioProgress, emptyPortfolioProgress, sanitizePortfolioProgress } from '@beeready/shared/kru/portfolio';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import {
  KRU_PORTFOLIO_PREFIX,
  LEGACY_KRU_PORTFOLIO_PREFIX,
  kruWritesBlocked,
  onAccountDeleted,
  wasDeleted,
} from './kru-device-state';
import { useKruMe } from './kru-hooks';
import { readNativeItem, removeNativeItem, writeNativeItem } from './native-storage';

/**
 * The learner's portfolio checklist (ticks and notes). Kept on this device only, per account (a
 * shared device keeps each account apart); the page says so. It never leaves the device.
 */
const key = (userId: string) => `${KRU_PORTFOLIO_PREFIX}${userId}`;
const legacyKey = (userId: string) => `${LEGACY_KRU_PORTFOLIO_PREFIX}${userId}`;
const FLUSH_DEBOUNCE_MS = 300;
const pendingWrites = new Map<string, { timer: ReturnType<typeof setTimeout>; value: PortfolioProgress }>();
const inFlightNativeWrites = new Map<string, { promise: Promise<void>; value: PortfolioProgress }>();

function ls(): Storage | null {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function queueNativeWrite(userId: string, value: PortfolioProgress): Promise<void> {
  if (kruWritesBlocked(userId)) return Promise.resolve();
  const prev = inFlightNativeWrites.get(userId);
  const serialized = JSON.stringify(value);
  const entry: { promise: Promise<void>; value: PortfolioProgress } = {
    value,
    promise: Promise.resolve(),
  };
  entry.promise = (prev?.promise ?? Promise.resolve())
    .catch(() => {})
    .then(() => {
      if (kruWritesBlocked(userId)) return;
      return writeNativeItem(key(userId), serialized);
    })
    .finally(() => {
      if (inFlightNativeWrites.get(userId) === entry) inFlightNativeWrites.delete(userId);
    });
  inFlightNativeWrites.set(userId, entry);
  return entry.promise;
}

function writeNow(userId: string, value: PortfolioProgress): void {
  if (kruWritesBlocked(userId)) return;
  if (Platform.OS !== 'web') {
    void queueNativeWrite(userId, value).catch(() => {});
    return;
  }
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

function clearPortfolioWrites(userId: string): void {
  cancelPendingWrite(userId);
  const inFlight = inFlightNativeWrites.get(userId);
  inFlightNativeWrites.delete(userId);
  if (Platform.OS !== 'web' && inFlight) {
    void inFlight.promise
      .catch(() => {})
      .then(() => removeNativeItem(key(userId)))
      .catch(() => {});
  }
}

function readPortfolioSync(userId: string): PortfolioProgress {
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
  return next;
}

async function readPortfolioNative(
  userId: string,
  isCancelled: () => boolean,
): Promise<{ progress: PortfolioProgress; migrateLegacy: boolean; dropLegacy: boolean }> {
  let progress = emptyPortfolioProgress();
  let migrateLegacy = false;
  let dropLegacy = false;
  try {
    const [raw, oldRaw] = await Promise.all([readNativeItem(key(userId)), readNativeItem(legacyKey(userId))]);
    if (isCancelled() || wasDeleted(userId)) {
      return { progress: emptyPortfolioProgress(), migrateLegacy: false, dropLegacy: false };
    }
    if (raw) {
      progress = sanitizePortfolioProgress(JSON.parse(raw));
      dropLegacy = oldRaw !== null && oldRaw !== undefined;
    } else if (oldRaw) {
      progress = sanitizePortfolioProgress(JSON.parse(oldRaw));
      migrateLegacy = true;
    }
  } catch {
    // unreadable copy: start clean
  }
  return { progress, migrateLegacy, dropLegacy };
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
  const dirtyRef = useRef(false);

  useEffect(() => {
    dirtyRef.current = false;
    if (!userId || wasDeleted(userId)) {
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
    if (Platform.OS === 'web') {
      setProgress(readPortfolioSync(userId));
      setReady(true);
      return () => flushPortfolioDraft(userId);
    }
    const inFlight = inFlightNativeWrites.get(userId);
    if (inFlight) {
      setProgress(inFlight.value);
      setReady(true);
      return () => flushPortfolioDraft(userId);
    }
    let cancelled = false;
    setProgress(emptyPortfolioProgress());
    setReady(false);
    void readPortfolioNative(userId, () => cancelled).then(({ progress: next, migrateLegacy, dropLegacy }) => {
      if (cancelled || wasDeleted(userId)) return;
      if (dropLegacy && !kruWritesBlocked(userId)) {
        void removeNativeItem(legacyKey(userId)).catch(() => {});
      }
      const stale = dirtyRef.current || pendingWrites.has(userId) || inFlightNativeWrites.has(userId);
      if (!stale) {
        setProgress(next);
        if (migrateLegacy && !kruWritesBlocked(userId)) {
          void queueNativeWrite(userId, next)
            .then(() => {
              if (!wasDeleted(userId)) return removeNativeItem(legacyKey(userId));
            })
            .catch(() => {});
        }
      }
      setReady(true);
    });
    return () => {
      cancelled = true;
      flushPortfolioDraft(userId);
    };
  }, [userId]);

  useEffect(
    () =>
      onAccountDeleted(() => {
        if (userId && wasDeleted(userId)) {
          clearPortfolioWrites(userId);
          setProgress(emptyPortfolioProgress());
          setReady(false);
        }
      }),
    [userId],
  );

  const update = useCallback(
    (fn: (p: PortfolioProgress) => PortfolioProgress) => {
      if (!userId || wasDeleted(userId)) return;
      dirtyRef.current = true;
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
