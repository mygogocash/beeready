import { describe, expect, it } from 'vitest';

import {
  ANSWER_FIELDS,
  KRU_CATALOG,
  KRU_MAJORS,
  KRU_MAJOR_CODES,
  KRU_MAJOR_IDS,
  KRU_R2_FLASHCARDS_KEY,
  KRU_R2_MANIFEST_KEY,
  KRU_R2_PREFIX,
  PUBLIC_QUESTION_FIELDS,
  type KruR2Manifest,
  type KruR2TrackShard,
  isKruMajorId,
  isKruR2Manifest,
  isKruR2TrackShard,
  kruMajor,
  kruMajorByCode,
  kruSubject,
  kruTrackKey,
  parseKruProfile,
  toPublicPack,
  validateKruCatalog,
} from '../src';

describe('wave2 teaching majors', () => {
  it('defines all 15 majors (14 official + ประถมศึกษา split from major-07) with matching ids, codes, and Thai titles', () => {
    expect(KRU_MAJORS).toHaveLength(15);
    expect(KRU_MAJOR_IDS).toHaveLength(15);
    expect(KRU_MAJOR_CODES).toHaveLength(15);
    expect(new Set(KRU_MAJORS.map((m) => m.id)).size).toBe(15);
    expect(new Set(KRU_MAJORS.map((m) => m.code)).size).toBe(15);

    for (let i = 1; i <= 15; i++) {
      const padded = String(i).padStart(2, '0');
      const id = `major-${padded}`;
      const code = `MAJOR_${padded}`;
      expect(isKruMajorId(id)).toBe(true);
      expect(kruMajor(id)?.code).toBe(code);
      expect(kruMajorByCode(code)?.id).toBe(id);
      expect(kruMajor(id)?.title.length).toBeGreaterThan(0);
      expect(kruMajor(id)?.shortTitle.length).toBeGreaterThan(0);
    }

    expect(kruMajor('major-01')?.title).toBe('ภาษาไทย');
    expect(kruMajor('major-14')?.title).toBe('อุตสาหกรรมศิลป์');
    expect(kruMajor('major-15')?.shortTitle).toBe('ประถมศึกษา');
    // major-07 keeps the combined title until its ประถม sets move to major-15
    expect(kruMajor('major-07')?.title).toBe('การศึกษาปฐมวัยและประถมศึกษา');
  });

  it('rejects unknown major ids and codes', () => {
    expect(isKruMajorId('major-00')).toBe(false);
    expect(isKruMajorId('major-16')).toBe(false);
    expect(isKruMajorId('MAJOR_01')).toBe(false);
    expect(isKruMajorId(null)).toBe(false);
    expect(isKruMajorId(undefined)).toBe(false);
    expect(isKruMajorId(1)).toBe(false);
    expect(kruMajor('major-99')).toBeUndefined();
    expect(kruMajorByCode('MAJOR_99')).toBeUndefined();
  });
});

describe('wave2 profile.majorId validation', () => {
  const base = { nickname: 'มายด์', birthday: '2000-02-14', avatar: { id: 'bee', color: '#F6B23E' } };
  const today = '2026-12-13';

  it('accepts valid majorId, null, empty string, and undefined', () => {
    const withMajor = parseKruProfile({ ...base, majorId: 'major-02' }, today);
    expect(withMajor.ok).toBe(true);
    if (withMajor.ok) expect(withMajor.profile.majorId).toBe('major-02');

    const withNull = parseKruProfile({ ...base, majorId: null }, today);
    expect(withNull.ok).toBe(true);
    if (withNull.ok) expect(withNull.profile.majorId).toBeNull();

    const withEmpty = parseKruProfile({ ...base, majorId: '' }, today);
    expect(withEmpty.ok).toBe(true);
    if (withEmpty.ok) expect(withEmpty.profile.majorId).toBeNull();

    const withUndef = parseKruProfile(base, today);
    expect(withUndef.ok).toBe(true);
    if (withUndef.ok) expect('majorId' in withUndef.profile).toBe(false);
  });

  it('rejects invalid non-null majorId values', () => {
    for (const bad of ['major-00', 'major-99', 'thai', 123, {}]) {
      const res = parseKruProfile({ ...base, majorId: bad }, today);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.errors.majorId).toBeTruthy();
    }
  });
});

describe('wave2 public vs answer field allow-lists', () => {
  it('exposes difficulty publicly and keeps refRule/trapNote server-only', () => {
    expect((PUBLIC_QUESTION_FIELDS as readonly string[])).toContain('difficulty');
    expect((PUBLIC_QUESTION_FIELDS as readonly string[])).not.toContain('refRule');
    expect((PUBLIC_QUESTION_FIELDS as readonly string[])).not.toContain('trapNote');
    expect((ANSWER_FIELDS as readonly string[])).toContain('refRule');
    expect((ANSWER_FIELDS as readonly string[])).toContain('trapNote');
  });

  it('strips refRule and trapNote in toPublicPack while keeping difficulty', () => {
    const pub = toPublicPack({
      id: 'p1',
      version: 1,
      examId: 'kru-assistant',
      title: 'Test',
      kind: 'subject',
      sample: false,
      questions: [
        {
          id: 'q1',
          subjectId: 'a-teacher',
          topicId: 'a-teacher-admin',
          prompt: 'Prompt',
          choices: ['a', 'b', 'c', 'd'],
          difficulty: 3,
          answerIndex: 1,
          explanation: 'Exp',
          refRule: 'ม.10',
          trapNote: 'ระวังคำว่าไม่',
        },
      ],
    });
    expect(pub.sample).toBe(false);
    expect(pub.questions[0]).toEqual({
      id: 'q1',
      subjectId: 'a-teacher',
      topicId: 'a-teacher-admin',
      prompt: 'Prompt',
      choices: ['a', 'b', 'c', 'd'],
      difficulty: 3,
    });
  });
});

describe('wave2 catalog alignment', () => {
  it('passes validateKruCatalog and keeps exactly the 4 bundled sets', () => {
    expect(validateKruCatalog(KRU_CATALOG)).toEqual([]);
    expect(KRU_CATALOG.sets.map((s) => s.id)).toEqual(['a-full-1', 'a-analysis-1', 'a-english-1', 'a-teacher-1']);
  });

  it('retains legacy a-teacher-* topic ids and includes CAT01/CAT03/CAT04/CAT05/major-01..14/c-sjt topics', () => {
    const topicIds = (subjectId: string) => new Set(kruSubject(KRU_CATALOG, subjectId)?.topics.map((t) => t.id));

    const analysis = topicIds('a-analysis');
    for (const id of ['a-analysis-inequalities', 'a-analysis-tables', 'a-analysis-logic']) {
      expect(analysis.has(id), id).toBe(true);
    }

    const teacher = topicIds('a-teacher');
    for (const id of [
      'a-teacher-law',
      'a-teacher-ethics',
      'a-teacher-rules',
      'a-teacher-current',
      'a-teacher-admin',
      'a-teacher-governance',
      'a-teacher-procedure',
      'a-teacher-conduct',
    ]) {
      expect(teacher.has(id), id).toBe(true);
    }

    const teaching = topicIds('b-teaching');
    for (const id of ['b-teaching-curriculum', 'b-teaching-psychology', 'b-teaching-assessment']) {
      expect(teaching.has(id), id).toBe(true);
    }

    expect(topicIds('b-law').has('b-law-education')).toBe(true);

    const major = topicIds('b-major');
    for (const id of ['b-major-stem', 'b-major-humanities', 'b-major-early', ...KRU_MAJOR_IDS.map((m) => `b-${m}`)]) {
      expect(major.has(id), id).toBe(true);
    }

    const sjt = kruSubject(KRU_CATALOG, 'c-sjt');
    expect(sjt?.fullMarks).toBe(100);
    expect(sjt?.topics.map((t) => t.id)).toEqual(['c-sjt-ethics', 'c-sjt-demo']);
  });
});

describe('wave2 R2 schema guards', () => {
  it('defines canonical R2 keys', () => {
    expect(KRU_R2_PREFIX).toBe('kru/live');
    expect(KRU_R2_MANIFEST_KEY).toBe('kru/live/manifest.json');
    expect(KRU_R2_FLASHCARDS_KEY).toBe('kru/live/flashcards.json');
    expect(kruTrackKey('b-major-01')).toBe('kru/live/tracks/b-major-01.json');
  });

  const validManifest: KruR2Manifest = {
    version: '2026.12.19-1',
    updatedAt: '2026-12-19T09:00:00Z',
    source: 'drive-golden-seed',
    totalQuestions: 10,
    flashcardCount: 5,
    tracks: [
      {
        id: 'b-major-01',
        key: 'kru/live/tracks/b-major-01.json',
        partId: 'b',
        subjectId: 'b-major',
        majorId: 'major-01',
        questionCount: 10,
        topicIds: ['b-major-01'],
      },
    ],
    sets: [
      {
        id: 'r2-b-major-01-1',
        partId: 'b',
        kind: 'subject',
        subjectId: 'b-major',
        majorId: 'major-01',
        number: 1,
        title: 'วิชาเอกภาษาไทย ชุดที่ 1',
        questionCount: 10,
        topicIds: ['b-major-01'],
      },
    ],
  };

  const validShard: KruR2TrackShard = {
    version: '2026.12.19-1',
    trackId: 'b-major-01',
    partId: 'b',
    subjectId: 'b-major',
    majorId: 'major-01',
    questions: [
      {
        id: 'gs-m01-0001',
        subjectId: 'b-major',
        topicId: 'b-major-01',
        prompt: 'คำถามตัวอย่าง',
        choices: ['ก', 'ข', 'ค', 'ง'],
        answerIndex: 0,
        explanation: 'คำอธิบายตัวอย่าง',
        difficulty: 2,
        refRule: 'หลักภาษาไทย',
        trapNote: 'ระวังสระเสียงสั้น',
        sample: false,
      },
    ],
  };

  it('validates KruR2Manifest positive and negative cases', () => {
    expect(isKruR2Manifest(validManifest)).toBe(true);
    expect(isKruR2Manifest(null)).toBe(false);
    expect(isKruR2Manifest([])).toBe(false);
    expect(isKruR2Manifest({ ...validManifest, version: '' })).toBe(false);
    expect(isKruR2Manifest({ ...validManifest, totalQuestions: -1 })).toBe(false);
    expect(isKruR2Manifest({ ...validManifest, flashcardCount: 1.5 })).toBe(false);
    expect(isKruR2Manifest({ ...validManifest, tracks: [{ ...validManifest.tracks[0]!, partId: 'z' }] })).toBe(false);
    expect(isKruR2Manifest({ ...validManifest, tracks: [{ ...validManifest.tracks[0]!, majorId: 'major-99' }] })).toBe(false);
    expect(isKruR2Manifest({ ...validManifest, sets: [{ ...validManifest.sets[0]!, kind: 'invalid' }] })).toBe(false);
  });

  it('validates KruR2TrackShard positive and negative cases', () => {
    expect(isKruR2TrackShard(validShard)).toBe(true);
    expect(isKruR2TrackShard(null)).toBe(false);
    expect(isKruR2TrackShard({ ...validShard, partId: 'x' })).toBe(false);
    expect(isKruR2TrackShard({ ...validShard, majorId: 'major-99' })).toBe(false);
    expect(isKruR2TrackShard({ ...validShard, questions: [{ ...validShard.questions[0]!, answerIndex: 4 }] })).toBe(false);
    expect(isKruR2TrackShard({ ...validShard, questions: [{ ...validShard.questions[0]!, difficulty: 6 }] })).toBe(false);
    expect(isKruR2TrackShard({ ...validShard, questions: [{ ...validShard.questions[0]!, choices: ['only-one'] }] })).toBe(false);
    expect(isKruR2TrackShard({ ...validShard, questions: [{ ...validShard.questions[0]!, refRule: 123 }] })).toBe(false);
  });
});
