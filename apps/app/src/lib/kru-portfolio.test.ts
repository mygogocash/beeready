// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { afterEach, beforeEach, describe, expect, it, mock, test } from 'bun:test';

// Bun shares mock.module() across files unless --isolate is passed, which would replace
// ./native-storage in native-storage.test.ts. Re-run this file in a clean child process.
if (process.env.KRU_PORTFOLIO_ISOLATED !== '1') {
  test('kru-portfolio suite (isolated mock registry)', () => {
    const proc = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, KRU_PORTFOLIO_ISOLATED: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    if (proc.exitCode !== 0) {
      throw new Error(
        `kru-portfolio isolated test failed (exit ${proc.exitCode}):\n${new TextDecoder().decode(proc.stdout)}\n${new TextDecoder().decode(proc.stderr)}`,
      );
    }
    expect(proc.exitCode).toBe(0);
  });
} else {
const mockPlatform: { OS: 'web' | 'ios' | 'android' } = { OS: 'web' };
const appStateListeners = new Set<(s: string) => void>();

mock.module('react-native', () => ({
  Platform: mockPlatform,
  AppState: {
    addEventListener: (_evt: string, fn: (s: string) => void) => {
      appStateListeners.add(fn);
      return { remove: () => appStateListeners.delete(fn) };
    },
  },
}));

mock.module('./kru-hooks', () => ({
  useKruMe: () => null,
}));

// Minimal synchronous hook runner supporting useState, useRef, useCallback, and useEffect.
let activeHook: ReturnType<typeof createHookHost> | null = null;
function depsChanged(prev: unknown[] | undefined, next: unknown[] | undefined): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}
function createHookHost() {
  const states: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const callbacks: { fn: unknown; deps: unknown[] | undefined }[] = [];
  const effects: { fn: () => void | (() => void); deps: unknown[] | undefined; cleanup?: () => void }[] = [];
  let sIdx = 0;
  let rIdx = 0;
  let cIdx = 0;
  let eIdx = 0;
  let unmounted = false;
  let pendingEffectIndices: number[] = [];

  return {
    states,
    get unmounted() {
      return unmounted;
    },
    useState(init: unknown) {
      const i = sIdx++;
      if (!(i in states)) {
        states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
      }
      const setState = (val: unknown) => {
        if (unmounted) {
          throw new Error('setState called after unmount');
        }
        states[i] = typeof val === 'function' ? (val as (c: unknown) => unknown)(states[i]) : val;
      };
      return [states[i], setState];
    },
    useRef(init: unknown) {
      const i = rIdx++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useCallback(fn: unknown, deps?: unknown[]) {
      const i = cIdx++;
      if (!callbacks[i] || depsChanged(callbacks[i].deps, deps)) {
        callbacks[i] = { fn, deps };
      }
      return callbacks[i].fn;
    },
    useEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const i = eIdx++;
      const prev = effects[i];
      if (!prev || depsChanged(prev.deps, deps)) {
        effects[i] = { fn, deps, cleanup: prev?.cleanup };
        pendingEffectIndices.push(i);
      }
    },
    render<T>(fn: () => T): T {
      if (unmounted) throw new Error('render called after unmount');
      sIdx = 0;
      rIdx = 0;
      cIdx = 0;
      eIdx = 0;
      pendingEffectIndices = [];
      activeHook = this;
      let result!: T;
      try {
        result = fn();
      } finally {
        activeHook = null;
      }
      for (const i of pendingEffectIndices) {
        effects[i].cleanup?.();
        const cleanup = effects[i].fn();
        effects[i].cleanup = typeof cleanup === 'function' ? cleanup : undefined;
      }
      return result;
    },
    unmount() {
      if (unmounted) return;
      unmounted = true;
      for (const e of effects) e?.cleanup?.();
    },
  };
}

mock.module('react', () => ({
  useState: (init: unknown) => activeHook!.useState(init),
  useRef: (init: unknown) => activeHook!.useRef(init),
  useCallback: (fn: unknown, deps?: unknown[]) => activeHook!.useCallback(fn, deps),
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => activeHook!.useEffect(fn, deps),
}));

const nativeDisk = new Map<string, string>();
let readOverride: ((key: string) => Promise<string | null>) | null = null;
let writeOverride: ((key: string, value: string) => Promise<void>) | null = null;
let removeOverride: ((key: string) => Promise<void>) | null = null;
const nativeReads: string[] = [];
const nativeWrites: [string, string][] = [];
const nativeRemoves: string[] = [];

mock.module('./native-storage', () => ({
  installNativeStorage: async () => {},
  readNativeItem: async (k: string) => {
    nativeReads.push(k);
    if (readOverride) return readOverride(k);
    return nativeDisk.get(k) ?? null;
  },
  writeNativeItem: async (k: string, v: string) => {
    nativeWrites.push([k, v]);
    if (writeOverride) return writeOverride(k, v);
    nativeDisk.set(k, v);
  },
  removeNativeItem: async (k: string) => {
    nativeRemoves.push(k);
    if (removeOverride) return removeOverride(k);
    nativeDisk.delete(k);
  },
  removeNativeKeysByPrefix: async (prefix: string) => {
    for (const k of [...nativeDisk.keys()]) {
      if (k.startsWith(prefix)) nativeDisk.delete(k);
    }
  },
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

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i++) await Promise.resolve();
}

function createFakeStorage(map: Map<string, string>): Storage {
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

describe('kru-portfolio (device-state decoupling + web sync + native async)', () => {
  const webStore = new Map<string, string>();
  const origWindow = (globalThis as any).window;
  let hosts: ReturnType<typeof createHookHost>[] = [];
  let seq = 0;
  const uid = (tag: string) => `pf-${tag}-${++seq}`;

  const mount = (initialUserId: string | null) => {
    const host = createHookHost();
    hosts.push(host);
    let currentUserId = initialUserId;
    let mod: typeof import('./kru-portfolio');
    const api = {
      setMod(m: typeof import('./kru-portfolio')) {
        mod = m;
      },
      render(nextUserId = currentUserId) {
        currentUserId = nextUserId;
        return host.render(() => mod.useKruPortfolio(currentUserId));
      },
      unmount() {
        host.unmount();
      },
    };
    return api;
  };

  beforeEach(() => {
    webStore.clear();
    nativeDisk.clear();
    nativeReads.length = 0;
    nativeWrites.length = 0;
    nativeRemoves.length = 0;
    readOverride = null;
    writeOverride = null;
    removeOverride = null;
    hosts = [];
    (globalThis as any).window = { localStorage: createFakeStorage(webStore) };
  });

  afterEach(async () => {
    for (const h of hosts) h.unmount();
    const { flushPortfolioDraft } = await import('./kru-portfolio');
    flushPortfolioDraft();
    (globalThis as any).window = origWindow;
  });

  it('keeps synchronous localStorage hydration, legacy migration, and flush on web', async () => {
    mockPlatform.OS = 'web';
    const { KRU_PORTFOLIO_PREFIX, LEGACY_KRU_PORTFOLIO_PREFIX } = await import('./kru-device-state');
    const mod = await import('./kru-portfolio');

    const u1 = uid('web');
    webStore.set(`${KRU_PORTFOLIO_PREFIX}${u1}`, JSON.stringify({ ticks: { profile: [0, 2] }, notes: { profile: 'hi' } }));
    webStore.set(`${LEGACY_KRU_PORTFOLIO_PREFIX}${u1}`, JSON.stringify({ ticks: { profile: [1] }, notes: {} }));

    const h1 = mount(u1);
    h1.setMod(mod);
    h1.render(u1);
    const snap1 = h1.render(u1);
    expect(snap1.ready).toBe(true);
    expect(snap1.progress.ticks.profile).toEqual([0, 2]);
    expect(snap1.progress.notes.profile).toBe('hi');
    expect(webStore.has(`${LEGACY_KRU_PORTFOLIO_PREFIX}${u1}`)).toBe(false);
    expect(nativeReads.length).toBe(0);

    // Update + synchronous flush writes to web localStorage without calling native-storage.
    snap1.update((p) => ({ ...p, notes: { ...p.notes, profile: 'updated' } }));
    mod.flushPortfolioDraft(u1);
    expect(JSON.parse(webStore.get(`${KRU_PORTFOLIO_PREFIX}${u1}`)!).notes.profile).toBe('updated');
    expect(nativeWrites.length).toBe(0);

    // Legacy-only migration on web.
    const u2 = uid('web-legacy');
    webStore.set(`${LEGACY_KRU_PORTFOLIO_PREFIX}${u2}`, JSON.stringify({ ticks: { ethics: [0] }, notes: { ethics: 'm' } }));
    const h2 = mount(u2);
    h2.setMod(mod);
    h2.render(u2);
    const snap2 = h2.render(u2);
    expect(snap2.ready).toBe(true);
    expect(snap2.progress.ticks.ethics).toEqual([0]);
    expect(webStore.has(`${LEGACY_KRU_PORTFOLIO_PREFIX}${u2}`)).toBe(false);
    expect(JSON.parse(webStore.get(`${KRU_PORTFOLIO_PREFIX}${u2}`)!).notes.ethics).toBe('m');
  });

  it('hydrates asynchronously on native cold boot and migrates legacy keys only after write succeeds', async () => {
    mockPlatform.OS = 'ios';
    const { KRU_PORTFOLIO_PREFIX, LEGACY_KRU_PORTFOLIO_PREFIX } = await import('./kru-device-state');
    const mod = await import('./kru-portfolio');

    const u1 = uid('nat-boot');
    nativeDisk.set(`${KRU_PORTFOLIO_PREFIX}${u1}`, JSON.stringify({ ticks: { profile: [1] }, notes: { profile: 'saved' } }));

    const h1 = mount(u1);
    h1.setMod(mod);
    const initial = h1.render(u1);
    expect(initial.ready).toBe(false);
    expect(initial.progress.ticks).toEqual({});

    await flushMicrotasks();
    const loaded = h1.render(u1);
    expect(loaded.ready).toBe(true);
    expect(loaded.progress.ticks.profile).toEqual([1]);
    expect(loaded.progress.notes.profile).toBe('saved');

    // Legacy-only migration writes new key and removes legacy key after write completes.
    const u2 = uid('nat-legacy');
    nativeDisk.set(`${LEGACY_KRU_PORTFOLIO_PREFIX}${u2}`, JSON.stringify({ ticks: { service: [0] }, notes: {} }));
    const migWrite = deferred<void>();
    writeOverride = (k, v) => {
      nativeDisk.set(k, v);
      return migWrite.promise;
    };

    const h2 = mount(u2);
    h2.setMod(mod);
    h2.render(u2);
    await flushMicrotasks();
    const afterMig = h2.render(u2);
    expect(afterMig.ready).toBe(true);
    expect(afterMig.progress.ticks.service).toEqual([0]);
    expect(nativeDisk.has(`${KRU_PORTFOLIO_PREFIX}${u2}`)).toBe(true);
    // Legacy key is retained until the native write resolves.
    expect(nativeDisk.has(`${LEGACY_KRU_PORTFOLIO_PREFIX}${u2}`)).toBe(true);

    migWrite.resolve();
    await flushMicrotasks();
    expect(nativeDisk.has(`${LEGACY_KRU_PORTFOLIO_PREFIX}${u2}`)).toBe(false);
  });

  it('retains legacy key if native migration write fails', async () => {
    mockPlatform.OS = 'ios';
    const { LEGACY_KRU_PORTFOLIO_PREFIX } = await import('./kru-device-state');
    const mod = await import('./kru-portfolio');

    const u1 = uid('nat-mig-fail');
    nativeDisk.set(`${LEGACY_KRU_PORTFOLIO_PREFIX}${u1}`, JSON.stringify({ ticks: { finish: [0] }, notes: {} }));
    writeOverride = async () => {
      throw new Error('disk full');
    };

    const h = mount(u1);
    h.setMod(mod);
    h.render(u1);
    await flushMicrotasks();
    expect(h.render(u1).progress.ticks.finish).toEqual([0]);
    expect(nativeDisk.has(`${LEGACY_KRU_PORTFOLIO_PREFIX}${u1}`)).toBe(true);
  });

  it('discards stale native read when userId switches before completion', async () => {
    mockPlatform.OS = 'ios';
    const { KRU_PORTFOLIO_PREFIX } = await import('./kru-device-state');
    const mod = await import('./kru-portfolio');

    const u1 = uid('switch-1');
    const u2 = uid('switch-2');
    const d1 = deferred<string | null>();
    const d2 = deferred<string | null>();
    readOverride = (k) => {
      if (k === `${KRU_PORTFOLIO_PREFIX}${u1}`) return d1.promise;
      if (k === `${KRU_PORTFOLIO_PREFIX}${u2}`) return d2.promise;
      return Promise.resolve(null);
    };

    const h = mount(u1);
    h.setMod(mod);
    h.render(u1);
    h.render(u2);

    d2.resolve(JSON.stringify({ ticks: { profile: [2] }, notes: {} }));
    await flushMicrotasks();
    expect(h.render(u2).progress.ticks.profile).toEqual([2]);

    // Late completion for u1 must not clobber u2.
    d1.resolve(JSON.stringify({ ticks: { profile: [0] }, notes: { profile: 'stale' } }));
    await flushMicrotasks();
    const finalSnap = h.render(u2);
    expect(finalSnap.progress.ticks.profile).toEqual([2]);
    expect(finalSnap.progress.notes.profile).toBeUndefined();
  });

  it('ignores late native read after unmount', async () => {
    mockPlatform.OS = 'ios';
    const { KRU_PORTFOLIO_PREFIX } = await import('./kru-device-state');
    const mod = await import('./kru-portfolio');

    const u1 = uid('unmount');
    const d = deferred<string | null>();
    readOverride = (k) => (k === `${KRU_PORTFOLIO_PREFIX}${u1}` ? d.promise : Promise.resolve(null));

    const h = mount(u1);
    h.setMod(mod);
    h.render(u1);
    h.unmount();

    d.resolve(JSON.stringify({ ticks: { profile: [0] }, notes: {} }));
    await flushMicrotasks();
    // Hook host throws if setState was called after unmount; reaching here cleanly proves the guard worked.
    expect(true).toBe(true);
  });

  it('discards in-flight read and chains removeNativeItem after in-flight write on account deletion', async () => {
    mockPlatform.OS = 'ios';
    const { KRU_PORTFOLIO_PREFIX, markDeleted } = await import('./kru-device-state');
    const mod = await import('./kru-portfolio');

    // Case 1: account deleted while initial native read is still pending.
    const u1 = uid('del-read');
    const dRead = deferred<string | null>();
    readOverride = (k) => (k === `${KRU_PORTFOLIO_PREFIX}${u1}` ? dRead.promise : Promise.resolve(null));

    const h1 = mount(u1);
    h1.setMod(mod);
    h1.render(u1);
    markDeleted(u1);
    dRead.resolve(JSON.stringify({ ticks: { profile: [0] }, notes: { profile: 'ghost' } }));
    await flushMicrotasks();
    const snap1 = h1.render(u1);
    expect(snap1.ready).toBe(false);
    expect(snap1.progress.ticks).toEqual({});

    // Case 2: account deleted while a flushed native write is in flight.
    const u2 = uid('del-write');
    const dWrite = deferred<void>();
    readOverride = null;
    writeOverride = (k, v) => {
      nativeDisk.set(k, v);
      return dWrite.promise;
    };

    const h2 = mount(u2);
    h2.setMod(mod);
    h2.render(u2);
    await flushMicrotasks();
    const snap2 = h2.render(u2);
    snap2.update((p) => ({ ...p, notes: { profile: 'secret' } }));
    mod.flushPortfolioDraft(u2);

    // Trigger deletion before dWrite finishes; removeNativeItem must wait and run after dWrite.
    markDeleted(u2);
    expect(nativeRemoves.includes(`${KRU_PORTFOLIO_PREFIX}${u2}`)).toBe(false);
    dWrite.resolve();
    await flushMicrotasks();
    expect(nativeRemoves.includes(`${KRU_PORTFOLIO_PREFIX}${u2}`)).toBe(true);
    expect(nativeDisk.has(`${KRU_PORTFOLIO_PREFIX}${u2}`)).toBe(false);
    expect(h2.render(u2).ready).toBe(false);
  });

  it('preserves early update made during native hydration and reads in-flight flushed write on remount', async () => {
    mockPlatform.OS = 'ios';
    const { KRU_PORTFOLIO_PREFIX } = await import('./kru-device-state');
    const mod = await import('./kru-portfolio');

    // Early edit during async read is not overwritten when read resolves.
    const u1 = uid('dirty-race');
    const dRead = deferred<string | null>();
    readOverride = (k) => (k === `${KRU_PORTFOLIO_PREFIX}${u1}` ? dRead.promise : Promise.resolve(null));

    const h1 = mount(u1);
    h1.setMod(mod);
    h1.render(u1);
    h1.render(u1).update((p) => ({ ...p, notes: { profile: 'fresh-edit' } }));
    dRead.resolve(JSON.stringify({ ticks: { profile: [0] }, notes: { profile: 'stale-disk' } }));
    await flushMicrotasks();
    const afterLoad = h1.render(u1);
    expect(afterLoad.ready).toBe(true);
    expect(afterLoad.progress.notes.profile).toBe('fresh-edit');

    // Remount immediately after flush while writeNativeItem is still in flight reads the flushed value.
    const dWrite = deferred<void>();
    writeOverride = (k, v) => {
      nativeDisk.set(k, v);
      return dWrite.promise;
    };
    h1.unmount();

    readOverride = async () => JSON.stringify({ ticks: {}, notes: { profile: 'old-disk' } });
    const h2 = mount(u1);
    h2.setMod(mod);
    h2.render(u1);
    const remounted = h2.render(u1);
    expect(remounted.ready).toBe(true);
    expect(remounted.progress.notes.profile).toBe('fresh-edit');

    dWrite.resolve();
    await flushMicrotasks();
  });
});
}
