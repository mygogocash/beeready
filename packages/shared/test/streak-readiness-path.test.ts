import { describe, expect, it } from 'vitest';

import {
  FULL_CONFIDENCE_ANSWERS,
  computeReadiness,
  computeStreak,
  mergeUnitProgress,
  pathStates,
  placementLevel,
  placementUnlocks,
  topicMastery,
  unitState,
  weakestTopics,
} from '../src';

describe('computeStreak', () => {
  it('counts consecutive days ending today', () => {
    const s = computeStreak(['2026-12-09', '2026-12-10', '2026-12-11'], '2026-12-11');
    expect(s).toEqual({ current: 3, longest: 3, practisedToday: true, atRisk: false });
  });

  it('keeps yesterday’s streak alive until today ends', () => {
    const s = computeStreak(['2026-12-09', '2026-12-10'], '2026-12-11');
    expect(s).toEqual({ current: 2, longest: 2, practisedToday: false, atRisk: true });
  });

  it('breaks after a missed day', () => {
    const s = computeStreak(['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-09'], '2026-12-11');
    expect(s.current).toBe(0);
    expect(s.longest).toBe(3);
    expect(s.atRisk).toBe(false);
  });

  it('handles duplicates, unsorted input, month boundaries and future days', () => {
    const s = computeStreak(['2027-01-01', '2026-12-31', '2026-12-31', '2026-12-30', '2027-01-05'], '2027-01-01');
    expect(s.current).toBe(3);
    expect(s.longest).toBe(3);
  });

  it('is zero with no practice', () => {
    expect(computeStreak([], '2026-12-11')).toEqual({ current: 0, longest: 0, practisedToday: false, atRisk: false });
  });
});

const SUBJECTS = [
  { id: 'analytic', fullMarks: 100, passPct: 60, topics: [{ id: 'a.q' }, { id: 'a.v' }, { id: 'a.r' }] },
  { id: 'english', fullMarks: 50, passPct: 50, topics: [{ id: 'e.g' }] },
  { id: 'civil', fullMarks: 50, passPct: 60, topics: [{ id: 'c.e' }] },
];

describe('readiness', () => {
  it('scales accuracy by confidence', () => {
    expect(topicMastery(undefined)).toBe(0);
    expect(topicMastery({ attempts: 2, correct: 2 })).toBeCloseTo(0.2);
    expect(topicMastery({ attempts: FULL_CONFIDENCE_ANSWERS, correct: 8 })).toBeCloseTo(0.8);
    expect(topicMastery({ attempts: 40, correct: 30 })).toBeCloseTo(0.75);
  });

  it('is 0 for a new user', () => {
    const r = computeReadiness(SUBJECTS, []);
    expect(r.pct).toBe(0);
    expect(r.subjects.every((s) => s.pct === 0 && !s.onTrack)).toBe(true);
  });

  it('weights subjects by full marks and counts unpractised topics as 0', () => {
    const r = computeReadiness(SUBJECTS, [
      { topicId: 'a.q', subjectId: 'analytic', attempts: 10, correct: 9 },
      { topicId: 'a.v', subjectId: 'analytic', attempts: 10, correct: 9 },
      { topicId: 'a.r', subjectId: 'analytic', attempts: 10, correct: 9 },
      { topicId: 'e.g', subjectId: 'english', attempts: 10, correct: 5 },
    ]);
    // analytic 0.9 * 0.5 + english 0.5 * 0.25 + civil 0 * 0.25 = 0.575
    expect(r.pct).toBe(58);
    expect(r.subjects).toEqual([
      { subjectId: 'analytic', pct: 90, passPct: 60, onTrack: true },
      { subjectId: 'english', pct: 50, passPct: 50, onTrack: true },
      { subjectId: 'civil', pct: 0, passPct: 60, onTrack: false },
    ]);
  });

  it('reaches 100 only with full coverage and full accuracy', () => {
    const all = SUBJECTS.flatMap((s) =>
      s.topics.map((t) => ({ topicId: t.id, subjectId: s.id, attempts: 12, correct: 12 })),
    );
    expect(computeReadiness(SUBJECTS, all).pct).toBe(100);
  });

  it('lists weak topics, weakest first', () => {
    const weak = weakestTopics([
      { topicId: 'a', subjectId: 's', attempts: 10, correct: 9 }, // 90%: not weak
      { topicId: 'b', subjectId: 's', attempts: 10, correct: 2 },
      { topicId: 'c', subjectId: 's', attempts: 1, correct: 0 },
      { topicId: 'd', subjectId: 's', attempts: 5, correct: 3 },
      { topicId: 'e', subjectId: 's', attempts: 0, correct: 0 },
    ]);
    expect(weak.map((w) => w.topicId)).toEqual(['b', 'c', 'd']);
    expect(weakestTopics([], 3)).toEqual([]);
  });
});

describe('learning path', () => {
  const units = [{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }, { id: 'u4' }];

  it('starts with the first unit current and the rest locked', () => {
    expect(pathStates(units, {}).map((n) => n.state)).toEqual(['current', 'locked', 'locked', 'locked']);
  });

  it('unlocks the next unit after a pass (50% or more)', () => {
    const progress = {
      u1: { unitId: 'u1', bestPct: 80, stars: 2, attempts: 1 },
      u2: { unitId: 'u2', bestPct: 40, stars: 0, attempts: 1 },
    };
    const nodes = pathStates(units, progress);
    expect(nodes.map((n) => n.state)).toEqual(['done', 'current', 'locked', 'locked']);
    expect(nodes[0]!.stars).toBe(2);
    expect(nodes[1]!.bestPct).toBe(40);
  });

  it('marks placement-skipped units and starts after them', () => {
    expect(pathStates(units, {}, 2).map((n) => n.state)).toEqual(['skipped', 'skipped', 'current', 'locked']);
  });

  it('has no current unit when everything is passed', () => {
    const all = Object.fromEntries(units.map((u) => [u.id, { unitId: u.id, bestPct: 100, stars: 3, attempts: 1 }]));
    expect(pathStates(units, all).every((n) => n.state === 'done')).toBe(true);
  });

  it('keeps the best result across attempts', () => {
    const a = mergeUnitProgress(undefined, 'u1', 60);
    const b = mergeUnitProgress(a, 'u1', 40);
    const c = mergeUnitProgress(b, 'u1', 100);
    expect(b).toEqual({ unitId: 'u1', bestPct: 60, stars: 1, attempts: 2 });
    expect(c).toEqual({ unitId: 'u1', bestPct: 100, stars: 3, attempts: 3 });
  });
});

describe('placement', () => {
  const subjects = [
    { id: 'analytic', units: [1, 2, 3, 4, 5, 6] },
    { id: 'english', units: [1, 2, 3, 4] },
    { id: 'civil', units: [1, 2, 3, 4, 5] },
  ];

  it('unlocks nothing for guessing-level scores and all but the last unit for a perfect score', () => {
    expect(
      placementUnlocks(subjects, [
        { subjectId: 'analytic', correct: 1, total: 4 },
        { subjectId: 'english', correct: 3, total: 3 },
        { subjectId: 'civil', correct: 0, total: 3 },
      ]),
    ).toEqual({ analytic: 0, english: 3, civil: 0 });
  });

  it('unlocks in proportion to the score above chance', () => {
    expect(
      placementUnlocks(subjects, [
        { subjectId: 'analytic', correct: 3, total: 4 }, // (0.75-0.25)/0.75 = 0.667 * 5 = 3.3
        { subjectId: 'english', correct: 2, total: 3 }, // 0.556 * 3 = 1.67
        { subjectId: 'civil', correct: 2, total: 3 }, // 0.556 * 4 = 2.2
      ]),
    ).toEqual({ analytic: 3, english: 1, civil: 2 });
  });

  it('labels the level', () => {
    expect([0, 39, 40, 74, 75, 100].map(placementLevel)).toEqual([
      'beginner',
      'beginner',
      'intermediate',
      'intermediate',
      'advanced',
      'advanced',
    ]);
  });
});

describe('unitState', () => {
  const units = [{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }, { id: 'u4' }];
  const done = (unitId: string, bestPct: number) => ({ unitId, bestPct, stars: 0, attempts: 1 });

  it('only the first unit is open on a fresh path', () => {
    expect(unitState(units, {}, 0, 'u1')).toBe('current');
    expect(unitState(units, {}, 0, 'u2')).toBe('locked');
    expect(unitState(units, {}, 0, 'nope')).toBeUndefined();
  });
  it('passing a unit opens the next; failing does not', () => {
    expect(unitState(units, { u1: done('u1', 80) }, 0, 'u2')).toBe('current');
    expect(unitState(units, { u1: done('u1', 40) }, 0, 'u2')).toBe('locked');
    expect(unitState(units, { u1: done('u1', 80) }, 0, 'u1')).toBe('done');
  });
  it('placement skips open the leading units and the one after them', () => {
    expect(unitState(units, {}, 2, 'u2')).toBe('skipped');
    expect(unitState(units, {}, 2, 'u3')).toBe('current');
    expect(unitState(units, {}, 2, 'u4')).toBe('locked');
  });
});
