import { describe, expect, it } from 'vitest';

import { validateKruCatalog } from '../src/kru/catalog';
import { KRU_CATALOG } from '../src/kru/catalog-data';
import {
  DRIVE_CATEGORY_SUBTYPE_MAP,
  type DriveQuestionRecord,
  buildDriveImportBundle,
  mapDriveFlashcard,
  resolveDriveMapping,
  validateDriveQuestion,
  verifyDriveImportBundle,
} from '../src/kru/drive-mapper';
import { KRU_MAJORS } from '../src/kru/majors';
import { isKruR2Manifest, isKruR2TrackShard } from '../src/kru/r2-schema';

function makeValidRecord(overrides: Partial<DriveQuestionRecord> = {}): DriveQuestionRecord {
  const choices = overrides.choices ?? { ก: '10', ข: '20', ค: '30', ง: '40' };
  const answer = overrides.answer ?? 'ข';
  return {
    id: 'TEST-CAT01-number_series-001',
    exam_part: 'ภาค ก',
    category_id: 'CAT01',
    category_name: 'ความสามารถในการคิดวิเคราะห์',
    sub_type: 'number_series',
    difficulty: 3,
    question: 'จงหาพจน์ถัดไป: 5, 10, 15, ?',
    choices,
    answer,
    answer_text: choices[answer],
    explanation: 'เพิ่มขึ้นทีละ 5',
    ref_rule: 'อนุกรมเลขคณิต',
    trap_note: 'ระวังบวกผิดตำแหน่ง',
    ...overrides,
  };
}

describe('drive-mapper: category/subtype & major mappings', () => {
  const validTopics = new Map<string, string>();
  for (const part of KRU_CATALOG.parts) {
    for (const subject of part.subjects) {
      for (const topic of subject.topics) {
        validTopics.set(topic.id, subject.id);
      }
    }
  }

  it('maps all 24 (category_id, sub_type) pairs to valid KRU_CATALOG topics', () => {
    const entries = Object.entries(DRIVE_CATEGORY_SUBTYPE_MAP);
    expect(entries).toHaveLength(24);

    for (const [key, mapping] of entries) {
      const [categoryId, subType] = key.split('::') as [string, string];
      expect(validTopics.get(mapping.topicId), `${key} -> ${mapping.topicId}`).toBe(mapping.subjectId);
      expect(resolveDriveMapping(categoryId, subType)).toEqual(mapping);
    }
  });

  it('maps all 4 CAT03 sub_types to distinct CAT03 topics', () => {
    const cat03Keys = Object.keys(DRIVE_CATEGORY_SUBTYPE_MAP).filter((k) => k.startsWith('CAT03::'));
    expect(cat03Keys).toHaveLength(4);
    const topics = new Set(cat03Keys.map((k) => DRIVE_CATEGORY_SUBTYPE_MAP[k]!.topicId));
    expect(topics).toEqual(new Set(['a-teacher-admin', 'a-teacher-governance', 'a-teacher-procedure', 'a-teacher-conduct']));
  });

  it('maps all MAJOR_01..MAJOR_15 codes to major-01..major-15 and b-major-01..b-major-15', () => {
    expect(KRU_MAJORS).toHaveLength(15);
    for (const major of KRU_MAJORS) {
      const mapped = resolveDriveMapping(major.code, `${major.id}_any_subtype`);
      expect(mapped).toEqual({
        partId: 'b',
        subjectId: 'b-major',
        topicId: `b-${major.id}`,
        trackId: `b-${major.id}`,
        majorId: major.id,
      });
      expect(validTopics.get(`b-${major.id}`)).toBe('b-major');
    }
  });
});

describe('drive-mapper: 13-field validation', () => {
  it('maps a valid record preserving difficulty, refRule, trapNote, and answerIndex', () => {
    const res = validateDriveQuestion(makeValidRecord({ answer: 'ค', difficulty: 4 }), { source: 'golden', line: 1 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.partId).toBe('a');
    expect(res.value.subjectId).toBe('a-analysis');
    expect(res.value.trackId).toBe('a-analysis');
    expect(res.value.question).toEqual({
      id: 'TEST-CAT01-number_series-001',
      subjectId: 'a-analysis',
      topicId: 'a-analysis-series',
      prompt: 'จงหาพจน์ถัดไป: 5, 10, 15, ?',
      choices: ['10', '20', '30', '40'],
      answerIndex: 2,
      explanation: 'เพิ่มขึ้นทีละ 5',
      difficulty: 4,
      refRule: 'อนุกรมเลขคณิต',
      trapNote: 'ระวังบวกผิดตำแหน่ง',
    });
  });

  it('omits empty refRule/trapNote instead of emitting blank strings', () => {
    const res = validateDriveQuestion(makeValidRecord({ ref_rule: '  ', trap_note: '' }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.question.refRule).toBeUndefined();
    expect(res.value.question.trapNote).toBeUndefined();
  });

  it('rejects missing choice with structured error', () => {
    const bad = makeValidRecord() as unknown as Record<string, unknown>;
    bad.choices = { ก: '10', ข: '20', ค: '30' };
    const res = validateDriveQuestion(bad, { source: 'golden', line: 7 });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors.some((e) => e.field === 'choices.ง' && e.line === 7)).toBe(true);
  });

  it('rejects invalid answer key and mismatched answer_text', () => {
    const badKey = makeValidRecord() as unknown as Record<string, unknown>;
    badKey.answer = 'จ';
    const r1 = validateDriveQuestion(badKey);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.errors.some((e) => e.field === 'answer')).toBe(true);

    const mismatch = makeValidRecord({ answer: 'ก', answer_text: '999' });
    const r2 = validateDriveQuestion(mismatch);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.errors.some((e) => e.field === 'answer_text')).toBe(true);
  });

  it('rejects out-of-range or non-integer difficulty', () => {
    for (const d of [0, 6, 2.5, Number.NaN]) {
      const res = validateDriveQuestion(makeValidRecord({ difficulty: d }));
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.errors.some((e) => e.field === 'difficulty')).toBe(true);
    }
  });

  it('rejects unknown (category_id, sub_type)', () => {
    const res = validateDriveQuestion(makeValidRecord({ category_id: 'CAT99', sub_type: 'unknown' }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.some((e) => e.field === 'sub_type')).toBe(true);
  });
});

describe('drive-mapper: flashcards mapping', () => {
  it('maps core CAT01 and compound category flashcards', () => {
    const r1 = mapDriveFlashcard({
      card_id: 'fc-01',
      category_id: 'CAT01',
      major_code: null,
      card_type: 'concept_flashcard',
      doc_tier: 'core_prestudy',
      front: 'ถาม',
      back: 'ตอบ',
    });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(r1.value).toEqual({
      id: 'fc-01',
      subjectId: 'a-analysis',
      front: 'ถาม',
      back: 'ตอบ',
      tags: ['concept_flashcard', 'core_prestudy', 'CAT01'],
    });

    const r2 = mapDriveFlashcard({
      card_id: 'fc-02',
      category_id: 'CAT04_CAT06',
      major_code: null,
      front: 'ถาม 2',
      back: 'ตอบ 2',
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.value.subjectId).toBe('b-teaching');
    expect(r2.value.tags).toContain('CAT04_CAT06');
  });

  it('maps single major_code to majorId/topicId and comma-separated major_code to tags', () => {
    const single = mapDriveFlashcard({
      card_id: 'fc-m06',
      category_id: 'CAT05',
      major_code: 'MAJOR_06',
      card_type: 'worked_exam_drill',
      front: 'OSI กี่ชั้น',
      back: '7 ชั้น',
    });
    expect(single.ok).toBe(true);
    if (!single.ok) return;
    expect(single.value.subjectId).toBe('b-major');
    expect(single.value.majorId).toBe('major-06');
    expect(single.value.topicId).toBe('b-major-06');

    const multi = mapDriveFlashcard({
      card_id: 'fc-multi',
      category_id: 'CAT05',
      major_code: 'MAJOR_01,MAJOR_04',
      front: 'ทักษะภาษา',
      back: 'ฟัง พูด อ่าน เขียน',
    });
    expect(multi.ok).toBe(true);
    if (!multi.ok) return;
    expect(multi.value.subjectId).toBe('b-major');
    expect(multi.value.majorId).toBeUndefined();
    expect(multi.value.tags).toEqual(expect.arrayContaining(['major-01', 'major-04']));
  });

  it('rejects missing front/back and unknown major_code', () => {
    const res = mapDriveFlashcard({ card_id: 'fc-bad', category_id: 'CAT05', major_code: 'MAJOR_99', front: '', back: 'x' });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors.some((e) => e.field === 'front')).toBe(true);
    expect(res.errors.some((e) => e.field === 'major_code')).toBe(true);
  });
});

describe('drive-mapper: bundle generation & R2 schema guards', () => {
  it('builds manifest and track shards passing validators with zero ID collisions', () => {
    const mapped = [
      ...Object.keys(DRIVE_CATEGORY_SUBTYPE_MAP).map((key, idx) => {
        const [category_id, sub_type] = key.split('::') as [string, string];
        const res = validateDriveQuestion(
          makeValidRecord({
            id: `Q-GOLD-${idx + 1}`,
            category_id,
            sub_type,
            difficulty: ((idx % 5) + 1) as 1 | 2 | 3 | 4 | 5,
          }),
        );
        if (!res.ok) throw new Error(JSON.stringify(res.errors));
        return res.value;
      }),
      ...KRU_MAJORS.map((m, idx) => {
        const res = validateDriveQuestion(
          makeValidRecord({
            id: `Q-MAJ-${m.code}`,
            exam_part: 'ภาค ข',
            category_id: m.code,
            sub_type: `${m.id}_test`,
            difficulty: ((idx % 5) + 1) as 1 | 2 | 3 | 4 | 5,
          }),
        );
        if (!res.ok) throw new Error(JSON.stringify(res.errors));
        return res.value;
      }),
    ];

    const fc = mapDriveFlashcard({ card_id: 'fc-1', category_id: 'CAT01', front: 'F', back: 'B' });
    if (!fc.ok) throw new Error(JSON.stringify(fc.errors));

    const bundle = buildDriveImportBundle(mapped, [fc.value], {
      version: 'test-v1',
      updatedAt: '2026-01-01T00:00:00.000Z',
      source: 'unit-test',
      setSize: 5,
      partAFullMockCount: 1,
      partBFullMockCount: 1,
    });

    expect(isKruR2Manifest(bundle.manifest)).toBe(true);
    const s0 = bundle.manifest.sets[0]!;
    expect(isKruR2Manifest({ ...bundle.manifest, sets: [{ ...s0, order: 0 }] })).toBe(true);
    expect(isKruR2Manifest({ ...bundle.manifest, sets: [{ ...s0, order: -1 }] })).toBe(false);
    expect(isKruR2Manifest({ ...bundle.manifest, sets: [{ ...s0, order: 1.5 }] })).toBe(false);
    expect(bundle.tracks.length).toBe(7 + KRU_MAJORS.length);
    for (const shard of bundle.tracks) {
      expect(isKruR2TrackShard(shard)).toBe(true);
    }
    expect(bundle.manifest.totalQuestions).toBe(24 + KRU_MAJORS.length);
    expect(bundle.manifest.flashcardCount).toBe(1);
    expect(verifyDriveImportBundle(bundle)).toEqual([]);

    const bundledIds = new Set(KRU_CATALOG.sets.map((s) => s.id));
    for (const set of bundle.manifest.sets) {
      expect(bundledIds.has(set.id), `collision with bundled set ${set.id}`).toBe(false);
    }

    const majorSets = bundle.manifest.sets.filter((s) => s.majorId !== undefined);
    expect(majorSets).toHaveLength(KRU_MAJORS.length);
    expect(validateKruCatalog({ ...KRU_CATALOG, sets: [...KRU_CATALOG.sets, ...bundle.manifest.sets] })).toEqual([]);
  });

  it('rejects duplicate question IDs when building a bundle', () => {
    const r = validateDriveQuestion(makeValidRecord({ id: 'DUP-1' }));
    if (!r.ok) throw new Error('expected valid');
    expect(() => buildDriveImportBundle([r.value, r.value], [])).toThrow(/Duplicate question IDs/);
  });
});
