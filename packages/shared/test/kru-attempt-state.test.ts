import { describe, expect, it } from 'vitest';

import type { KruAttemptState } from '../src/kru/api';
import { holdsNewer, mergeAttemptStates, parseAttemptStamps, stampChanges } from '../src/kru/attempt-state';

const s = (answers: Record<string, number | null>, flagged: string[] = [], at: Record<string, number> = {}): KruAttemptState => ({ answers, flagged, current: 0, at });

describe('attempt state merge', () => {
  it('stamps only what changed, never older than the last change', () => {
    const a = stampChanges(s({ q1: 0 }, [], { 'a:q1': 100 }), s({ q1: 0, q2: 1 }, ['q1']), 50);
    expect(a.at).toEqual({ 'a:q1': 100, 'a:q2': 101, 'f:q1': 101 });
  });

  it('keeps the later change per question, also a change back to the saved answer', () => {
    // Server holds q1=0. Page A changed q1 to 1 at t=10; page B (restored from A) changed it back at t=20.
    const server = s({ q1: 0 }, [], { 'a:q1': 5 });
    const pageA = s({ q1: 1, q2: 2 }, [], { 'a:q1': 10, 'a:q2': 30 });
    const pageB = s({ q1: 0 }, [], { 'a:q1': 20 });
    const ab = mergeAttemptStates(pageB, mergeAttemptStates(pageA, server));
    const ba = mergeAttemptStates(pageA, mergeAttemptStates(pageB, server));
    expect(ab.answers).toEqual({ q1: 0, q2: 2 });
    expect(ba.answers).toEqual({ q1: 0, q2: 2 });
  });

  it('merges flags the same way, and the server wins a tie', () => {
    const mine = s({}, ['q1'], { 'f:q1': 10, 'f:q2': 3 });
    const theirs = s({}, ['q2'], { 'f:q2': 3 });
    expect(mergeAttemptStates(mine, theirs).flagged.sort()).toEqual(['q1', 'q2']);
    expect(mergeAttemptStates(s({ q1: 1 }), s({ q1: 2 })).answers).toEqual({ q1: 2 });
  });

  it('accepts stamps only for the attempt\'s questions', () => {
    const ids = new Set(['q1']);
    expect(parseAttemptStamps({ 'a:q1': 5, 'f:q1': 6 }, ids)).toEqual({ 'a:q1': 5, 'f:q1': 6 });
    expect(parseAttemptStamps(undefined, ids)).toEqual({});
    expect(parseAttemptStamps({ 'a:q9': 5 }, ids)).toBeNull();
    expect(parseAttemptStamps({ 'a:q1': -1 }, ids)).toBeNull();
    expect(parseAttemptStamps({ 'x:q1': 1 }, ids)).toBeNull();
  });

  it('keeps a change back to the saved answer when its copy is later read with an older one', () => {
    // Server q1=0. Page A changes q1 to 1 (t=10); page B restores it and changes it back (t=20), but
    // B's save fails. Page C opens with only B's copy: same answers as the server, newer time.
    const server = s({ q1: 0 }, [], { 'a:q1': 5 });
    const pageB = s({ q1: 0 }, [], { 'a:q1': 20 });
    const atC = mergeAttemptStates(pageB, server);
    expect(atC.answers).toEqual(server.answers);
    expect(holdsNewer(atC, server)).toBe(true); // so C saves it, stamps included
    // Server now holds B's time; A then rewrites its older copy with a new q2 answer.
    const saved = atC;
    const pageA = s({ q1: 1, q2: 2 }, [], { 'a:q1': 10, 'a:q2': 30 });
    const later = mergeAttemptStates(pageA, saved);
    expect(later.answers).toEqual({ q1: 0, q2: 2 });
    expect(holdsNewer(saved, saved)).toBe(false);
  });

  it('decides two edits with the same time by value, whatever the order', () => {
    const a = s({ q1: 1 }, ['q2'], { 'a:q1': 50, 'f:q2': 50 });
    const b = s({ q1: 3 }, [], { 'a:q1': 50, 'f:q2': 50 });
    expect(mergeAttemptStates(a, b).answers).toEqual({ q1: 3 });
    expect(mergeAttemptStates(b, a).answers).toEqual({ q1: 3 });
    expect(mergeAttemptStates(a, b).flagged).toEqual(['q2']);
    expect(mergeAttemptStates(b, a).flagged).toEqual(['q2']);
  });
});
