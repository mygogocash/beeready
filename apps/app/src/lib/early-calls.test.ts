// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { expect, test } from 'bun:test';

import { startEarly, takeEarly } from './early-calls';

test('a call started early is used once, only for the learner it was started for', async () => {
  let calls = 0;
  const load = (who: string) => () => {
    calls += 1;
    return Promise.resolve(`data of ${who}`);
  };
  startEarly('analysis', 'ann', load('ann'));
  startEarly('analysis', 'ann', load('ann')); // already running: not started twice
  expect(calls).toBe(1);
  // /me says the learner is Ann: her early answer is used, not a new call.
  expect(await takeEarly('analysis', 'ann', load('ann'))).toBe('data of ann');
  expect(calls).toBe(1);
  // Used up: the next ask (a reload) is a fresh call.
  expect(await takeEarly('analysis', 'ann', load('ann'))).toBe('data of ann');
  expect(calls).toBe(2);
});

test('/me says another learner: the early answer for the remembered one is never handed over', async () => {
  startEarly('calendar', 'ann', () => Promise.resolve('data of ann'));
  expect(await takeEarly('calendar', 'bob', () => Promise.resolve('data of bob'))).toBe('data of bob');
});

test('a failed early call does not raise an unhandled error and the page loads for itself', async () => {
  startEarly('analysis', 'ann', () => Promise.reject(new Error('401')));
  await expect(takeEarly('analysis', 'bob', () => Promise.resolve('fresh'))).resolves.toBe('fresh');
});
