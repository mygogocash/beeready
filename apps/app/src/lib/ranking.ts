import { type RankingResponse, weekIdOf } from '@beeready/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from './api';
import { useStore } from './store';

/**
 * The weekly board (tab อันดับ): this week's and last week's standings from GET /api/ranking.
 * Kept in memory only (not localStorage): coming back to the tab shows the last board at once and
 * refreshes it. The countdown runs on the device clock from the server's `msLeft`, so a phone with
 * a wrong clock still shows the right time left.
 */
export interface RankingData {
  current: RankingResponse;
  previous: RankingResponse | null;
  /** Device time when the current week ends (receipt time + msLeft). */
  endsAt: number;
  /** Whose board it is and the refresh key it was fetched with. */
  userId: string;
  key: string;
}

export type RankingState =
  | { status: 'loading'; data: null }
  | { status: 'error'; data: RankingData | null }
  | { status: 'ok'; data: RankingData; refreshing: boolean };

let cache: RankingData | null = null;

/**
 * Loads the board once the device has a session, and again when it changes for this user: a set
 * accepted by the server, a new board name, another account, or a new week.
 */
export function useRanking(): RankingState & { retry: () => void; msLeft: number } {
  const userId = useStore((s) => s.user?.id ?? null);
  const sync = useStore((s) => s.sync);
  const attempts = useStore((s) => s.server?.totals.attempts ?? 0);
  const name = useStore((s) => s.server?.displayName ?? '');
  const [now, setNow] = useState(() => Date.now());
  const week = weekIdOf(now);
  const key = userId ? `${week}.${attempts}.${name}` : '';

  const [state, setState] = useState<RankingState>(() =>
    cache && cache.userId === userId && cache.key.startsWith(`${week}.`)
      ? { status: 'ok', data: cache, refreshing: true }
      : { status: 'loading', data: null },
  );
  const [nonce, setNonce] = useState(0);
  const latest = useRef(0);

  const load = useCallback(async (uid: string, k: string, previousKey: string) => {
    const call = ++latest.current;
    setState((s) =>
      s.data?.userId === uid ? { status: 'ok', data: s.data, refreshing: true } : { status: 'loading', data: null },
    );
    try {
      const [current, previous] = await Promise.all([
        api.ranking('current', k),
        api.ranking('previous', previousKey).catch(() => null),
      ]);
      if (call !== latest.current) return;
      const data: RankingData = { current, previous, endsAt: Date.now() + current.msLeft, userId: uid, key: k };
      cache = data;
      setState({ status: 'ok', data, refreshing: false });
    } catch {
      if (call !== latest.current) return;
      setState((s) => ({ status: 'error', data: s.data }));
    }
  }, []);

  useEffect(() => {
    if (userId) void load(userId, key, `${week}.${name}`);
    else if (sync === 'offline') setState((s) => ({ status: 'error', data: s.data }));
    // `key` covers week, attempts and name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, key, sync === 'offline', nonce, load]);

  // The countdown: every 30 seconds, on the device clock.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  // The week the server counts has ended (its deadline, not the device's week, which can be wrong):
  // load both boards again, past the browser cache.
  const endsAt = state.data?.endsAt ?? 0;
  const ended = endsAt > 0 && now >= endsAt;
  useEffect(() => {
    if (ended && userId) void load(userId, `${key}.end${endsAt}`, `${week}.${name}.end${endsAt}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);

  return {
    ...state,
    msLeft: Math.max(0, endsAt - now),
    retry: () => setNonce((n) => n + 1),
  };
}
