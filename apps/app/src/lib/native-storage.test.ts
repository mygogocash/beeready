// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { expect, mock, test } from 'bun:test';

const disk = new Map<string, string>([['br:bee-free-id', 'abc'], ['other', 'x']]);
mock.module('@react-native-async-storage/async-storage', () => ({
  default: {
    getAllKeys: async () => [...disk.keys()],
    multiGet: async (keys: string[]) => keys.map((k) => [k, disk.get(k) ?? null]),
    setItem: async (k: string, v: string) => void disk.set(k, v),
    removeItem: async (k: string) => void disk.delete(k),
    multiRemove: async (keys: string[]) => keys.forEach((k) => disk.delete(k)),
  },
}));

test('loads saved values, then writes through', async () => {
  delete (globalThis as any).localStorage;
  const { installNativeStorage } = await import('./native-storage');
  await installNativeStorage();
  const ls = (globalThis as any).localStorage;
  expect(ls.getItem('bee-free-id')).toBe('abc');
  expect(ls.getItem('other')).toBeNull();
  ls.setItem('k', 'v');
  await Promise.resolve();
  expect(disk.get('br:k')).toBe('v');
  ls.removeItem('k');
  await Promise.resolve();
  expect(disk.has('br:k')).toBe(false);
});
