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
const LAZY_PREFIXES = ['br:bee.kru-ink.', 'br:bee.kru-portfolio.'] as const;
const isLazyKey = (prefixedKey: string) => LAZY_PREFIXES.some((p) => prefixedKey.startsWith(p));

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
  getItem?(k: string): Promise<string | null>;
  multiGet(keys: readonly string[]): Promise<readonly (readonly [string, string | null])[]>;
  setItem(k: string, v: string): Promise<void>;
  removeItem(k: string): Promise<void>;
  multiRemove(keys: readonly string[]): Promise<void>;
};

let ready: Promise<void> | null = null;
let activeBackend: AsyncStore | null = null;
const mem = new Map<string, string>();
const lazyKeys = new Set<string>();
let keyCache: string[] | null = null;
const invalidateKeys = () => {
  keyCache = null;
};
const getKeys = (): string[] => {
  if (!keyCache) {
    const all = new Set<string>(mem.keys());
    for (const k of lazyKeys) all.add(k);
    keyCache = [...all];
  }
  return keyCache;
};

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
    activeBackend = backend;
    if (backend) {
      try {
        const allKeys = (await backend.getAllKeys()).filter((k) => k.startsWith(PREFIX));
        const bootKeys: string[] = [];
        for (const k of allKeys) {
          if (isLazyKey(k)) lazyKeys.add(k.slice(PREFIX.length));
          else bootKeys.push(k);
        }
        if (bootKeys.length > 0) {
          for (const [k, v] of await backend.multiGet(bootKeys)) {
            if (v !== null) mem.set(k.slice(PREFIX.length), v);
          }
        }
        invalidateKeys();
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
        const isNew = !mem.has(k) && !lazyKeys.has(k);
        mem.set(k, value);
        lazyKeys.delete(k);
        if (isNew) invalidateKeys();
        persist((b) => b.setItem(PREFIX + k, value));
      },
      removeItem: (k) => {
        const hadMem = mem.delete(k);
        const hadLazy = lazyKeys.delete(k);
        if (hadMem || hadLazy) invalidateKeys();
        persist((b) => b.removeItem(PREFIX + k));
      },
      clear: () => {
        const keys = getKeys().map((k) => PREFIX + k);
        mem.clear();
        lazyKeys.clear();
        invalidateKeys();
        persist((b) => b.multiRemove(keys));
      },
      key: (i) => getKeys()[i] ?? null,
      get length() {
        return getKeys().length;
      },
    };
    Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true, writable: true });
  })();
  return ready;
}

/** Reads an item on demand from AsyncStorage (for lazy keys excluded from boot hydration). */
export async function readNativeItem(key: string): Promise<string | null> {
  if (ready) await ready;
  if (mem.has(key)) return mem.get(key)!;
  if (!activeBackend) return null;
  try {
    const prefixed = PREFIX + key;
    if (typeof activeBackend.getItem === 'function') return await activeBackend.getItem(prefixed);
    const rows = await activeBackend.multiGet([prefixed]);
    return rows[0]?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Writes an item directly to AsyncStorage (or in-memory fallback when no native module is present). */
export async function writeNativeItem(key: string, value: string): Promise<void> {
  if (ready) await ready;
  const text = String(value);
  if (!activeBackend) {
    const isNew = !mem.has(key) && !lazyKeys.has(key);
    mem.set(key, text);
    lazyKeys.delete(key);
    if (isNew) invalidateKeys();
    return;
  }
  const prefixed = PREFIX + key;
  if (mem.has(key)) {
    mem.set(key, text);
  } else if (!lazyKeys.has(key)) {
    lazyKeys.add(key);
    invalidateKeys();
  }
  await activeBackend.setItem(prefixed, text);
}

/** Removes an item from memory/key cache and AsyncStorage on demand. */
export async function removeNativeItem(key: string): Promise<void> {
  if (ready) await ready;
  const hadMem = mem.delete(key);
  const hadLazy = lazyKeys.delete(key);
  if (hadMem || hadLazy) invalidateKeys();
  if (!activeBackend) return;
  await activeBackend.removeItem(PREFIX + key);
}

/** Removes all persisted keys matching an unprefixed prefix (e.g. account deletion for ink keys). */
export async function removeNativeKeysByPrefix(prefix: string): Promise<void> {
  if (ready) await ready;
  const matched: string[] = [];
  for (const k of getKeys()) {
    if (k.startsWith(prefix)) matched.push(k);
  }
  if (matched.length > 0) {
    for (const k of matched) {
      mem.delete(k);
      lazyKeys.delete(k);
    }
    invalidateKeys();
  }
  if (!activeBackend || matched.length === 0) return;
  await activeBackend.multiRemove(matched.map((k) => PREFIX + k));
}

