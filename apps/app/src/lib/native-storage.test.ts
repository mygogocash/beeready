// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { expect, mock, test } from 'bun:test';

const disk = new Map<string, string>([
  ['br:bee-free-id', 'abc'],
  ['br:bee.kru-ink.u1.l1', '{"v":1,"strokes":[]}'],
  ['br:bee.kru-portfolio.u1', '{"done":{}}'],
  ['other', 'x'],
]);
const multiGetCalls: string[][] = [];

mock.module('@react-native-async-storage/async-storage', () => ({
  default: {
    getAllKeys: async () => [...disk.keys()],
    multiGet: async (keys: string[]) => {
      multiGetCalls.push([...keys]);
      return keys.map((k) => [k, disk.get(k) ?? null]);
    },
    setItem: async (k: string, v: string) => void disk.set(k, v),
    removeItem: async (k: string) => void disk.delete(k),
    multiRemove: async (keys: string[]) => keys.forEach((k) => disk.delete(k)),
  },
}));

test('excludes ink and portfolio keys from boot hydration, caches key list, and reads/writes lazily', async () => {
  delete (globalThis as any).localStorage;
  const {
    installNativeStorage,
    readNativeItem,
    removeNativeItem,
    removeNativeKeysByPrefix,
    writeNativeItem,
  } = await import('./native-storage');
  await installNativeStorage();
  const ls = (globalThis as any).localStorage;

  // Startup multiGet only hydrates non-lazy prefixed keys.
  expect(multiGetCalls).toEqual([['br:bee-free-id']]);
  expect(ls.getItem('bee-free-id')).toBe('abc');
  expect(ls.getItem('other')).toBeNull();
  expect(ls.getItem('bee.kru-ink.u1.l1')).toBeNull();
  expect(ls.getItem('bee.kru-portfolio.u1')).toBeNull();

  // Key enumeration still exposes lazy key names for account-deletion cleanup.
  const keys = Array.from({ length: ls.length }, (_, i) => ls.key(i));
  expect(keys.sort()).toEqual(['bee-free-id', 'bee.kru-ink.u1.l1', 'bee.kru-portfolio.u1']);
  expect(ls.key(99)).toBeNull();

  // On-demand async read/write/remove for lazy keys.
  expect(await readNativeItem('bee.kru-ink.u1.l1')).toBe('{"v":1,"strokes":[]}');
  expect(await readNativeItem('bee.kru-portfolio.u1')).toBe('{"done":{}}');
  await writeNativeItem('bee.kru-ink.u1.l2', '{"v":1,"strokes":[1]}');
  expect(disk.get('br:bee.kru-ink.u1.l2')).toBe('{"v":1,"strokes":[1]}');
  await removeNativeKeysByPrefix('bee.kru-ink.u1.');
  expect(disk.has('br:bee.kru-ink.u1.l1')).toBe(false);
  expect(disk.has('br:bee.kru-ink.u1.l2')).toBe(false);
  expect(disk.has('br:bee.kru-portfolio.u1')).toBe(true);
  await removeNativeItem('bee.kru-portfolio.u1');
  expect(disk.has('br:bee.kru-portfolio.u1')).toBe(false);

  // Sync write-through continues to work for normal keys.
  ls.setItem('k', 'v');
  await Promise.resolve();
  expect(disk.get('br:k')).toBe('v');
  expect(ls.length).toBe(2);
  ls.removeItem('k');
  await Promise.resolve();
  expect(disk.has('br:k')).toBe(false);
  expect(ls.length).toBe(1);
});
