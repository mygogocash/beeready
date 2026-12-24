// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { expect, test } from 'bun:test';

const load = (n: string) => import(`./read-mode?${n}`);
const storage = (start: Record<string, string> = {}) => {
  const m = new Map(Object.entries(start));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

test('highlighted until the learner picks plain, and the pick is kept', async () => {
  globalThis.localStorage = storage();
  const a = await load('a');
  expect(a.readMode()).toBe('mark');
  a.setReadMode('plain');
  expect(a.readMode()).toBe('plain');
  // A new visit reads the kept choice.
  expect((await load('b')).readMode()).toBe('plain');
});

test('still works for this visit when storage is blocked', async () => {
  const no = () => {
    throw new Error('blocked');
  };
  globalThis.localStorage = { getItem: no, setItem: no };
  const c = await load('c');
  expect(c.readMode()).toBe('mark');
  c.setReadMode('plain');
  expect(c.readMode()).toBe('plain');
});
