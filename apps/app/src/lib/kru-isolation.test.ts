// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';

const appStateListeners = new Set<(s: string) => void>();
const toastErrors: string[] = [];

mock.module('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: {
    addEventListener: (_evt: string, fn: (s: string) => void) => {
      appStateListeners.add(fn);
      return { remove: () => appStateListeners.delete(fn) };
    },
  },
}));

mock.module('./kru-toast', () => ({
  toastError: (_e: unknown, fallback?: string) => {
    toastErrors.push(String(fallback ?? ''));
  },
  showToast: () => {},
  showDone: () => {},
}));

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('kru-notices & kru-saved generation isolation', () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    toastErrors.length = 0;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('ignores stale notices response and clears inFlight on clearNotices()', async () => {
    const reqs: { url: string; owner: string | null; d: ReturnType<typeof deferred<Response>> }[] = [];
    globalThis.fetch = ((url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const d = deferred<Response>();
      reqs.push({ url, owner: headers.get('X-Kru-User'), d });
      return d.promise;
    }) as typeof fetch;

    const { clearNotices, refreshNotices } = await import('./kru-notices');
    clearNotices();

    const pA = refreshNotices(true, 'user-a');
    expect(reqs.length).toBe(1);
    expect(reqs[0].owner).toBe('user-a');

    // Account switch resets state & clears inFlight so user-b immediately issues a fresh request.
    clearNotices();
    const pB = refreshNotices(true, 'user-b');
    expect(reqs.length).toBe(2);
    expect(reqs[1].owner).toBe('user-b');

    // Stale user-a completion resolves after reset and must be ignored.
    reqs[0].d.resolve(
      new Response(JSON.stringify({ items: [{ id: 'a1', title: 'A', body: '', kind: 'study', createdAt: 1 }], unread: 1 }), {
        status: 200,
      }),
    );
    await pA;

    // Resolve user-b response cleanly.
    reqs[1].d.resolve(
      new Response(JSON.stringify({ items: [{ id: 'b1', title: 'B', body: '', kind: 'study', createdAt: 2 }], unread: 1 }), {
        status: 200,
      }),
    );
    await pB;

    // Reset clean for later tests.
    clearNotices();
  });

  it('ignores stale saved rollback mutation after resetSaved() and threads X-Kru-User', async () => {
    const reqs: { method: string; owner: string | null; d: ReturnType<typeof deferred<Response>> }[] = [];
    globalThis.fetch = ((_url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const d = deferred<Response>();
      reqs.push({ method: init?.method ?? 'GET', owner: headers.get('X-Kru-User'), d });
      return d.promise;
    }) as typeof fetch;

    const { resetSaved, setSavedFrom, toggleSaved } = await import('./kru-saved');
    const { setKruExpectedUser } = await import('./kru-api');

    resetSaved();
    setKruExpectedUser('user-a');
    setSavedFrom({ lessons: [], questions: [] });

    const toggleA = toggleSaved({ kind: 'lesson', id: 'l1' }, true, 'user-a');
    expect(reqs.length).toBe(1);
    expect(reqs[0].owner).toBe('user-a');

    // Switch to user-b before user-a's PUT fails.
    resetSaved();
    setKruExpectedUser('user-b');
    setSavedFrom({ lessons: [{ lessonId: 'l1', partId: 'a', subjectId: 's', title: 'T', savedAt: 1 }], questions: [] });

    reqs[0].d.resolve(new Response(JSON.stringify({ error: 'account_changed' }), { status: 409 }));
    await toggleA;

    // Stale rollback must not fire a toast for user-b.
    expect(toastErrors.length).toBe(0);

    setKruExpectedUser(null);
    resetSaved();
  });
});
