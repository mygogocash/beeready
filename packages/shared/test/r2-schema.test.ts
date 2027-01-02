import { describe, expect, it } from 'vitest';

import {
  KRU_R2_FLASHCARDS_KEY,
  KRU_R2_PREFIX,
  KRU_R2_PREFIX_RE,
  type KruR2Manifest,
  isKruR2Manifest,
  isValidKruR2Prefix,
  kruFlashcardsKey,
  kruLessonKey,
  kruReleasePrefix,
  kruTrackKey,
} from '../src';

const baseManifest: KruR2Manifest = {
  version: '2027.01.02',
  updatedAt: '2027-01-02T00:00:00.000Z',
  source: 'test',
  totalQuestions: 10,
  flashcardCount: 2,
  tracks: [
    {
      id: 'a-analysis',
      key: kruTrackKey('a-analysis'),
      partId: 'a',
      subjectId: 'a-analysis',
      questionCount: 10,
    },
  ],
  sets: [],
};

describe('kru R2 releasePrefix helpers & manifest validation', () => {
  it('accepts kru/live and safe kru/releases/<version> prefixes and rejects traversal/invalid ones', () => {
    expect(KRU_R2_PREFIX_RE.test(KRU_R2_PREFIX)).toBe(true);
    expect(isValidKruR2Prefix('kru/live')).toBe(true);
    expect(isValidKruR2Prefix('kru/releases/v2027.01.02-rc1')).toBe(true);
    expect(isValidKruR2Prefix('kru/releases/20270102_a')).toBe(true);

    // Regex alone permits '.', so '..' must be rejected explicitly by isValidKruR2Prefix & kruReleasePrefix.
    for (const bad of [
      '',
      'kru/other',
      'kru/live/',
      'kru/releases/',
      'kru/releases/.hidden',
      'kru/releases/v1..2',
      'kru/releases/a/../b',
      'kru/releases/v1/extra',
      `kru/releases/${'a'.repeat(65)}`,
    ]) {
      expect(isValidKruR2Prefix(bad), bad).toBe(false);
    }

    expect(kruReleasePrefix('2027.01.02-r1')).toBe('kru/releases/2027.01.02-r1');
    expect(() => kruReleasePrefix('v1..2')).toThrow();
    expect(() => kruReleasePrefix('../escape')).toThrow();
    expect(() => kruReleasePrefix('.dot')).toThrow();
  });

  it('builds prefixed track, lesson, and flashcards keys and defaults to kru/live', () => {
    const prefix = kruReleasePrefix('r2027-01');
    expect(kruFlashcardsKey()).toBe(KRU_R2_FLASHCARDS_KEY);
    expect(kruFlashcardsKey(prefix)).toBe('kru/releases/r2027-01/flashcards.json');
    expect(kruTrackKey('a-analysis')).toBe('kru/live/tracks/a-analysis.json');
    expect(kruTrackKey('a-analysis', prefix)).toBe('kru/releases/r2027-01/tracks/a-analysis.json');
    expect(kruLessonKey('a-en-grammar')).toBe('kru/live/lessons/a-en-grammar.json');
    expect(kruLessonKey('a-en-grammar', prefix)).toBe('kru/releases/r2027-01/lessons/a-en-grammar.json');

    expect(() => kruFlashcardsKey('kru/releases/v1..2')).toThrow();
    expect(() => kruTrackKey('a-analysis', 'kru/bad')).toThrow();
    expect(() => kruLessonKey('a-en-grammar', 'kru/releases/a..b')).toThrow();
  });

  it('validates releasePrefix and track keys inside isKruR2Manifest while keeping legacy manifests valid', () => {
    expect(isKruR2Manifest(baseManifest)).toBe(true);

    const releasePrefix = kruReleasePrefix('v2027.01');
    const releaseManifest: KruR2Manifest = {
      ...baseManifest,
      releasePrefix,
      tracks: [
        {
          ...baseManifest.tracks[0]!,
          key: kruTrackKey('a-analysis', releasePrefix),
        },
      ],
    };
    expect(isKruR2Manifest(releaseManifest)).toBe(true);

    // Mismatched track.key under releasePrefix must fail.
    expect(
      isKruR2Manifest({
        ...releaseManifest,
        tracks: [{ ...baseManifest.tracks[0]!, key: kruTrackKey('a-analysis') }],
      }),
    ).toBe(false);

    // Invalid releasePrefix (including '..') must fail.
    expect(isKruR2Manifest({ ...releaseManifest, releasePrefix: 'kru/releases/v1..2' })).toBe(false);
    expect(isKruR2Manifest({ ...releaseManifest, releasePrefix: 'kru/other' })).toBe(false);
  });
});
