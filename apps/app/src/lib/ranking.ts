import { RANKING_SETTLE_MS, type RankingResponse, weekIdOf } from '@beeready/shared';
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
  /** Device time when last week's standings become final, while they are not yet. */
  settlesAt: number | null;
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
  const retrying = useRef(false);
  const latest = useRef(0);

  const load = useCallback(async (uid: string, k: string, previousKey: string, reload = false) => {
    const call = ++latest.current;
    setState((s) =>
      s.data?.userId === uid ? { status: 'ok', data: s.data, refreshing: true } : { status: 'loading', data: null },
    );
    try {
      let previousFailed = false;
      const [current, fetched] = await Promise.all([
        api.ranking('current', k, reload),
        api.ranking('previous', previousKey, reload).catch(() => {
          previousFailed = true;
          return null;
        }),
      ]);
      if (call !== latest.current) return;
      // The server picks each request's week on its own: around Monday 00:00 the two answers can
      // straddle the change, so only a board that ends where this week starts is last week's. If
      // the new one is not, keep the one already shown when it is, and offer a refresh.
      const lastWeek = (r: RankingResponse | null) => (r && r.week.endsAt === current.week.startsAt ? r : null);
      const shown = cache?.userId === uid ? cache.previous : null;
      const previous = lastWeek(fetched) ?? lastWeek(shown);
      if (fetched && !lastWeek(fetched)) previousFailed = true;
      const received = Date.now();
      // The server's clock when it answered: the current week's end minus the time left.
      const serverNow = current.week.endsAt - current.msLeft;
      const settlesAt =
        previous && !previous.week.final ? received + Math.max(0, previous.week.endsAt + RANKING_SETTLE_MS - serverNow) : null;
      const data: RankingData = { current, previous, endsAt: received + current.msLeft, settlesAt, userId: uid, key: k };
      cache = data;
      // A failed part shows the refresh banner (with its retry) over what could be shown.
      setState(previousFailed ? { status: 'error', data } : { status: 'ok', data, refreshing: false });
    } catch {
      if (call !== latest.current) return;
      setState((s) => ({ status: 'error', data: s.data }));
    }
  }, []);

  useEffect(() => {
    // A retry asks the server past the browser cache, which can still hold the answer that failed
    // (a final week is cached for 5 minutes). Opening the tab uses the cache as usual.
    const reload = retrying.current;
    retrying.current = false;
    if (userId) void load(userId, key, `${week}.${name}`, reload);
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

  // Last week's standings were still settling: load them again once they are final.
  const settlesAt = state.data?.settlesAt ?? null;
  const settled = settlesAt !== null && now >= settlesAt;
  useEffect(() => {
    if (settled && userId) void load(userId, key, `${week}.${name}.final${settlesAt}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  return {
    ...state,
    msLeft: Math.max(0, endsAt - now),
    retry: () => {
      retrying.current = true;
      setNonce((n) => n + 1);
    },
  };
}
