/**
 * Keeps what the app saves with `localStorage` (unsent answers, cookie choice, plan intent, ref
 * code, free player id, portfolio, ink) after the app is closed, on phones.
 *
 * Native has no `localStorage`, and every caller reads it synchronously. So on startup this loads
 * everything saved into memory (one async read) and installs a `localStorage` that answers from
 * memory and writes through to AsyncStorage. Callers need no change.
 *
 * An installed build without the native module (older builds) keeps working as before: nothing is
 * installed, and the data lives in memory only.
 */
const PREFIX = 'br:';

type Store = {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
  clear(): void;
  key(i: number): string | null;
  readonly length: number;
};

type AsyncStore = {
  getAllKeys(): Promise<readonly string[]>;
  multiGet(keys: readonly string[]): Promise<readonly (readonly [string, string | null])[]>;
  setItem(k: string, v: string): Promise<void>;
  removeItem(k: string): Promise<void>;
  multiRemove(keys: readonly string[]): Promise<void>;
};

let ready: Promise<void> | null = null;

export function installNativeStorage(): Promise<void> {
  if (ready) return ready;
  ready = (async () => {
    let backend: AsyncStore | null = null;
    try {
      const mod = require('@react-native-async-storage/async-storage');
      backend = (mod?.default ?? mod) as AsyncStore;
      if (typeof backend?.getAllKeys !== 'function') backend = null;
    } catch {
      backend = null;
    }
    const g = globalThis as { localStorage?: unknown };
    if (typeof g.localStorage !== 'undefined' && g.localStorage !== null) return; // web, or already set
    const mem = new Map<string, string>();
    if (backend) {
      try {
        const keys = (await backend.getAllKeys()).filter((k) => k.startsWith(PREFIX));
        for (const [k, v] of await backend.multiGet(keys)) if (v !== null) mem.set(k.slice(PREFIX.length), v);
      } catch {
        // Unreadable: start empty rather than block the app.
      }
    }
    const persist = (fn: (b: AsyncStore) => Promise<void>) => {
      if (backend) fn(backend).catch(() => {});
    };
    const store: Store = {
      getItem: (k) => (mem.has(k) ? mem.get(k)! : null),
      setItem: (k, v) => {
        const value = String(v);
        mem.set(k, value);
        persist((b) => b.setItem(PREFIX + k, value));
      },
      removeItem: (k) => {
        mem.delete(k);
        persist((b) => b.removeItem(PREFIX + k));
      },
      clear: () => {
        const keys = [...mem.keys()].map((k) => PREFIX + k);
        mem.clear();
        persist((b) => b.multiRemove(keys));
      },
      key: (i) => [...mem.keys()][i] ?? null,
      get length() {
        return mem.size;
      },
    };
    Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true, writable: true });
  })();
  return ready;
}
