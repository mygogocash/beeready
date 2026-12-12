/**
 * Validates the source question packs (content/fixture/packs, with the answer key) against the catalog:
 * structure, answer keys, topics, units, the placement list and the mock exam's proportions and
 * timer. What the browser gets (content/fixture) is checked in answer-key.test.ts.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { type Catalog, type KeyedPack, isConfirmed, proportionalMinutes, splitHighlights } from '../src';

const PUBLIC_DIR = join(__dirname, '../../../content/fixture');
const PACKS_DIR = join(__dirname, '../../../content/fixture/packs');
const readJson = <T>(rel: string): T => JSON.parse(readFileSync(join(PACKS_DIR, rel), 'utf8')) as T;

const catalog = JSON.parse(readFileSync(join(PUBLIC_DIR, 'catalog.json'), 'utf8')) as Catalog;
const exam = catalog.exams.find((e) => e.id === 'ocsc-a-bachelor')!;
const subjects = exam.subjects!;
const packFiles = readdirSync(join(PACKS_DIR, 'ocsc-a')).filter((f) => f.endsWith('.json'));
const packs = new Map(packFiles.map((f) => [f, readJson<KeyedPack>(`ocsc-a/${f}`)]));
const allQuestions = [...packs.values()].flatMap((p) => p.questions);
const topicIds = new Set(subjects.flatMap((s) => s.topics.map((t) => t.id)));

describe('catalog', () => {
  it('models ก.พ. ภาค ก as checked with OCSC', () => {
    expect(exam.available).toBe(true);
    expect(subjects.map((s) => [s.id, s.fullMarks, s.passPct])).toEqual([
      ['analytic', 100, 60],
      ['english', 50, 50],
      ['civil', 50, 60],
    ]);
    expect(subjects.reduce((n, s) => n + s.fullMarks, 0)).toBe(200);
    expect(subjects.reduce((n, s) => n + s.questionCount, 0)).toBe(exam.realQuestionCount);
    expect(exam.source?.urls.length).toBeGreaterThan(0);
  });

  it('cites the official format: 3-hour sittings confirmed, question counts unconfirmed', () => {
    // Announcement for 2570 (27 Nov 2569), attachment 3: sittings 09.00-12.00 and 14.30-17.30.
    expect(exam.realMinutes).toBe(180);
    expect(isConfirmed(exam, 'realMinutes')).toBe(true);
    // No official source states 50/25/25: the UI must keep labelling them "ยังไม่ยืนยัน".
    expect(isConfirmed(exam, 'questionCount')).toBe(false);
    expect(exam.source!.urls[0]).toMatch(/^https:\/\/s3-bkk\.nipa\.cloud\/job3ocsc-pub\/OcscNews\/.+\.pdf$/);
    expect(exam.source!.notes).toContain('ข้อ 6');
    expect(exam.source!.notes).toContain('ข้อ 7');
    expect(exam.source!.notes).toContain('เอกสารแนบท้าย 3');
  });

  it('lists other exams as coming soon', () => {
    expect(catalog.exams.filter((e) => !e.available).length).toBeGreaterThanOrEqual(2);
  });

  it('points every subject and mock at a pack file with a matching version', () => {
    const paths = [...subjects.map((s) => s.pack), ...exam.mocks!.map((m) => m.pack)];
    for (const path of paths) {
      const file = path.replace('/packs/ocsc-a/', '');
      const pack = packs.get(file);
      expect(pack, path).toBeDefined();
      expect(file).toMatch(new RegExp(`\\.v${pack!.version}\\.json$`));
      expect(pack!.examId).toBe(exam.id);
    }
  });
});

describe('questions', () => {
  it('are all marked as original samples', () => {
    for (const p of packs.values()) {
      expect(p.sample).toBe(true);
      for (const q of p.questions) expect(q.sample, q.id).toBe(true);
    }
  });

  it('have unique IDs across all packs', () => {
    const ids = allQuestions.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('have four distinct choices, a valid answer, an explanation and a known topic', () => {
    for (const q of allQuestions) {
      expect(q.choices, q.id).toHaveLength(4);
      expect(new Set(q.choices.map((c) => c.trim())).size, q.id).toBe(4);
      expect(q.choices.every((c) => c.trim().length > 0), q.id).toBe(true);
      expect(Number.isInteger(q.answerIndex) && q.answerIndex >= 0 && q.answerIndex < 4, q.id).toBe(true);
      expect(q.explanation.trim().length, q.id).toBeGreaterThan(10);
      expect(topicIds.has(q.topicId), `${q.id} topic ${q.topicId}`).toBe(true);
      expect(q.topicId.startsWith(`${q.subjectId}.`), q.id).toBe(true);
    }
  });

  it('highlight a key term in every prompt, with balanced markup', () => {
    for (const q of allQuestions) {
      expect((q.prompt.match(/\*\*/g) ?? []).length % 2, q.id).toBe(0);
      expect(
        splitHighlights(q.prompt).some((r) => r.highlight),
        q.id,
      ).toBe(true);
    }
  });

  it('have well-formed tables', () => {
    for (const q of allQuestions.filter((x) => x.table)) {
      for (const row of q.table!.rows) expect(row, q.id).toHaveLength(q.table!.header.length);
    }
  });

  it('spread correct answers over all four positions', () => {
    const counts = [0, 0, 0, 0];
    for (const q of allQuestions) counts[q.answerIndex]! += 1;
    for (const c of counts) expect(c / allQuestions.length).toBeGreaterThan(0.12);
  });
});

describe('subject packs and units', () => {
  for (const subject of subjects) {
    it(`${subject.id}: every question belongs to exactly one unit of its topic`, () => {
      const pack = packs.get(subject.pack.replace('/packs/ocsc-a/', ''))!;
      expect(pack.kind).toBe('subject');
      expect(pack.subjectId).toBe(subject.id);
      const byId = new Map(pack.questions.map((q) => [q.id, q]));
      const seen = new Set<string>();
      for (const unit of subject.units) {
        expect(unit.questionIds.length, unit.id).toBeGreaterThanOrEqual(4);
        for (const id of unit.questionIds) {
          const q = byId.get(id);
          expect(q, `${unit.id} → ${id}`).toBeDefined();
          expect(q!.subjectId).toBe(subject.id);
          expect(unit.topicIds).toContain(q!.topicId);
          expect(seen.has(id), `${id} in two units`).toBe(false);
          seen.add(id);
        }
      }
      expect(seen.size).toBe(pack.questions.length);
      expect(pack.questions.length).toBeGreaterThanOrEqual(20);
      // Every topic of the subject is practised somewhere.
      for (const t of subject.topics) expect(pack.questions.some((q) => q.topicId === t.id), t.id).toBe(true);
    });
  }

  it('placement uses 10 practice questions covering every subject', () => {
    const practiceIds = new Set(
      [...packs.values()].filter((p) => p.kind === 'subject').flatMap((p) => p.questions.map((q) => q.id)),
    );
    expect(exam.placement).toHaveLength(10);
    for (const id of exam.placement!) expect(practiceIds.has(id), id).toBe(true);
    const bySubject = new Set(exam.placement!.map((id) => allQuestions.find((q) => q.id === id)!.subjectId));
    expect(bySubject.size).toBe(subjects.length);
  });
});

describe('mock exam', () => {
  const info = exam.mocks![0]!;
  const pack = packs.get(info.pack.replace('/packs/ocsc-a/', ''))!;

  it('has 30 new questions and a proportional timer', () => {
    expect(pack.kind).toBe('mock');
    expect(pack.questions).toHaveLength(info.questionCount);
    expect(info.questionCount).toBe(30);
    expect(info.minutes).toBe(proportionalMinutes(30, exam.realQuestionCount!, exam.realMinutes!));
    expect(info.minutes).toBe(54);
    expect(pack.timeLimitSec).toBe(info.minutes * 60);
    const practiceIds = new Set(
      [...packs.values()].filter((p) => p.kind === 'subject').flatMap((p) => p.questions.map((q) => q.id)),
    );
    for (const q of pack.questions) expect(practiceIds.has(q.id), q.id).toBe(false);
  });

  it('splits questions across subjects in proportion to the real exam (50/25/25)', () => {
    for (const s of subjects) {
      const n = pack.questions.filter((q) => q.subjectId === s.id).length;
      const expected = (info.questionCount * s.questionCount) / exam.realQuestionCount!;
      expect(Math.abs(n - expected), s.id).toBeLessThanOrEqual(1);
    }
  });
});
