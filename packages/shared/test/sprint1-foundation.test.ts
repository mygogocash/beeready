import { describe, expect, it } from 'vitest';

import {
  DEFAULT_LEARNING,
  DEFAULT_SESSIONS,
  KRU_CATALOG,
  isLearningSetting,
  isPricing,
  isSessionSetting,
  kruAnalysis,
  kruErrorMessage,
  validateLesson,
  type AnsweredQuestion,
  type LessonDoc,
} from '../src';
import {
  PRINT_BEES,
  renderPrintHtml,
  safeAssetUrl,
  type PrintAssets,
  type PrintLesson,
} from '../src/kru/print';

const NOW = Date.parse('2026-12-13T05:00:00Z');

const assets: PrintAssets = {
  logo: '/print/logo.svg',
  fonts: { sarabun400: '/s4.ttf', sarabun700: '/s7.ttf', grotesk700: '/g7.ttf' },
  bees: Object.fromEntries(PRINT_BEES.map((b) => [b, `/print/bee-${b}.webp`])) as PrintAssets['bees'],
};

const baseLesson: PrintLesson = {
  doc: {
    id: 'l1',
    version: 1,
    kicker: 'Grammar',
    title: 'Test',
    subtitle: 'Sub',
    sections: [{ id: 's1', title: 'S1', blocks: [{ type: 'paragraph', text: 'Body' }] }],
    quiz: ['q1', 'q2', 'q3', 'q4', 'q5'],
  },
  questions: ['q1', 'q2', 'q3', 'q4', 'q5'].map((id, i) => ({
    id,
    prompt: `Q ${id}`,
    choices: ['a', 'b', 'c', 'd'],
    answerIndex: i % 4,
  })),
};

describe('sprint1 billing & setting validators', () => {
  it('validates SessionSetting (1..20 integer)', () => {
    expect(DEFAULT_SESSIONS).toEqual({ maxDevices: 2 });
    expect(isSessionSetting({ maxDevices: 1 })).toBe(true);
    expect(isSessionSetting({ maxDevices: 20 })).toBe(true);
    expect(isSessionSetting({ maxDevices: 0 })).toBe(false);
    expect(isSessionSetting({ maxDevices: 21 })).toBe(false);
    expect(isSessionSetting({ maxDevices: 2.5 })).toBe(false);
    expect(isSessionSetting(null)).toBe(false);
    expect(isSessionSetting([])).toBe(false);
  });

  it('validates LearningSetting', () => {
    expect(DEFAULT_LEARNING).toEqual({ dailyPlanSize: 10, subjectPassPct: {} });
    expect(isLearningSetting({ dailyPlanSize: 1, subjectPassPct: {} })).toBe(true);
    expect(isLearningSetting({ dailyPlanSize: 50, subjectPassPct: { 'a-english': 70, 'b-edu': 100 } })).toBe(true);
    expect(isLearningSetting({ dailyPlanSize: 0, subjectPassPct: {} })).toBe(false);
    expect(isLearningSetting({ dailyPlanSize: 51, subjectPassPct: {} })).toBe(false);
    expect(isLearningSetting({ dailyPlanSize: 10.5, subjectPassPct: {} })).toBe(false);
    expect(isLearningSetting({ dailyPlanSize: 10, subjectPassPct: { Bad_Key: 60 } })).toBe(false);
    expect(isLearningSetting({ dailyPlanSize: 10, subjectPassPct: { 'a-english': 0 } })).toBe(false);
    expect(isLearningSetting({ dailyPlanSize: 10, subjectPassPct: { 'a-english': 101 } })).toBe(false);
    expect(isLearningSetting({ dailyPlanSize: 10, subjectPassPct: { 'a-english': 60.5 } })).toBe(false);
    expect(isLearningSetting({ dailyPlanSize: 10, subjectPassPct: [] })).toBe(false);
    expect(isLearningSetting({ dailyPlanSize: 10, subjectPassPct: new Map() })).toBe(false);
    const tooMany = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`s-${i}`, 60]));
    expect(isLearningSetting({ dailyPlanSize: 10, subjectPassPct: tooMany })).toBe(false);
    const nullProto = Object.create(null) as Record<string, number>;
    nullProto['a-english'] = 65;
    expect(isLearningSetting({ dailyPlanSize: 10, subjectPassPct: nullProto })).toBe(true);
  });

  it('enforces Stripe 10 THB minimum in isPricing', () => {
    expect(isPricing({ month: 10, year: 10, yearList: 10 })).toBe(true);
    expect(isPricing({ month: 9, year: 10, yearList: 10 })).toBe(false);
    expect(isPricing({ month: 10, year: 9, yearList: 10 })).toBe(false);
    expect(isPricing({ month: 10, year: 10, yearList: 9 })).toBe(false);
    expect(isPricing({ month: 1, year: 245, yearList: 540 })).toBe(false);
  });
});

describe('kruAnalysis per-subject passPct', () => {
  const ans = (subjectId: string, topicId: string, right: number, wrong: number): AnsweredQuestion[] => [
    ...Array.from({ length: right }, () => ({ partId: 'a' as const, subjectId, topicId, correct: true, at: NOW - 1000 })),
    ...Array.from({ length: wrong }, () => ({ partId: 'a' as const, subjectId, topicId, correct: false, at: NOW - 1000 })),
  ];

  it('applies override > subject.passPct > catalog.passPct and keeps part/overall at catalog.passPct', () => {
    const catalog = structuredClone(KRU_CATALOG);
    const eng = catalog.parts[0]!.subjects.find((s) => s.id === 'a-english')!;
    eng.passPct = 70;

    // English: 65% (below subject.passPct=70, above catalog.passPct=60)
    // Analysis: 149/250 = 59.6% (stays 59%, below 60% when passPct=60)
    const answers = [...ans('a-english', 'a-english-grammar', 13, 7), ...ans('a-analysis', 'a-analysis-series', 149, 101)];
    const a1 = kruAnalysis(catalog, answers, NOW);
    const partA1 = a1.parts.find((p) => p.partId === 'a')!;
    const engA1 = partA1.subjects.find((s) => s.subjectId === 'a-english')!;
    const anaA1 = partA1.subjects.find((s) => s.subjectId === 'a-analysis')!;

    expect(engA1.passPct).toBe(70);
    expect(engA1.status).toBe('near'); // 65 is within 5 below 70
    expect(engA1.gap).toBe(5);
    expect(engA1.topics.find((t) => t.topicId === 'a-english-grammar')?.status).toBe('near');

    expect(anaA1.passPct).toBe(60);
    expect(anaA1.pct).toBe(59);
    expect(anaA1.status).toBe('near');

    expect(a1.passPct).toBe(60);
    // Weighted exact part score: (59.6 * 100 + 65 * 50) / 150 = 61.4% -> pass line stays catalog.passPct (60)
    expect(partA1.status).toBe('just-pass');

    // Override beats subject.passPct
    const a2 = kruAnalysis(catalog, answers, NOW, 7, { 'a-english': 50 });
    const engA2 = a2.parts.find((p) => p.partId === 'a')!.subjects.find((s) => s.subjectId === 'a-english')!;
    expect(engA2.passPct).toBe(50);
    expect(engA2.status).toBe('pass');
    expect(engA2.gap).toBe(0);
  });
});

describe('kru print & lesson hardening', () => {
  it('rejects protocol-relative URLs in safeAssetUrl', () => {
    expect(() => safeAssetUrl('//evil.example/a.png')).toThrow();
    expect(safeAssetUrl('/print/a.png')).toBe('/print/a.png');
  });

  it('validates q.answerIndex with Number.isInteger and range', () => {
    const badFloat = {
      ...baseLesson,
      questions: baseLesson.questions.map((q, i) => (i === 0 ? { ...q, answerIndex: 1.5 } : q)),
    };
    expect(() => renderPrintHtml([badFloat], { mode: 'color', userName: 'u', assets })).toThrow(/answerIndex/);

    const badOutOfRange = {
      ...baseLesson,
      questions: baseLesson.questions.map((q, i) => (i === 0 ? { ...q, answerIndex: 4 } : q)),
    };
    expect(() => renderPrintHtml([badOutOfRange], { mode: 'color', userName: 'u', assets })).toThrow(/answerIndex/);
  });

  it('uses dynamic quiz count strip and guards score ranges for n < 3', () => {
    const twoQ: PrintLesson = { ...baseLesson, questions: baseLesson.questions.slice(0, 2) };
    const html2 = renderPrintHtml([twoQ], { mode: 'color', userName: 'u', assets });
    expect(html2).toContain('data-end="ลองทำ 2 ข้อ"');
    expect(html2).toContain('2 ข้อ → เยี่ยมมาก');
    expect(html2).toContain('1 ข้อ → อ่านวิธีคิด');
    expect(html2).toContain('0 ข้อ → กลับไปอ่าน');
    expect(html2).not.toContain('1–1 ข้อ');

    const oneQ: PrintLesson = { ...baseLesson, questions: baseLesson.questions.slice(0, 1) };
    const html1 = renderPrintHtml([oneQ], { mode: 'color', userName: 'u', assets });
    expect(html1).toContain('data-end="ลองทำ 1 ข้อ"');
    expect(html1).not.toContain('1–0 ข้อ');

    const zeroQ: PrintLesson = { ...baseLesson, questions: [] };
    const html0 = renderPrintHtml([zeroQ], { mode: 'color', userName: 'u', assets });
    expect(html0).toContain('data-end="ลองทำ 0 ข้อ"');
    expect(html0).not.toContain('ทำถูกกี่ข้อ?');
  });

  it('guards validateLesson against malformed inputs without throwing', () => {
    const malformed = {
      id: 'm1',
      version: 1,
      title: 'T',
      subtitle: 'S',
      sections: [
        null,
        {
          id: 's1',
          title: 'S1',
          blocks: [
            null,
            { type: 'table' },
            { type: 'list' },
            { type: 'paragraph', text: 123 },
          ],
        },
      ],
      quiz: ['q1', 'q2', 'q3', 'q4', 'q5'],
    } as unknown as LessonDoc;
    const errs = validateLesson(malformed);
    expect(errs.some((e) => e.includes('invalid section'))).toBe(true);
    expect(errs.some((e) => e.includes('invalid block'))).toBe(true);
    expect(errs.some((e) => e.includes('table without header'))).toBe(true);
    expect(errs.some((e) => e.includes('table missing rows'))).toBe(true);
    expect(errs.some((e) => e.includes('empty list'))).toBe(true);
    expect(errs.some((e) => e.includes('empty paragraph'))).toBe(true);
  });

  it('includes Thai messages for new Sprint 1 error codes', () => {
    expect(kruErrorMessage(401, 'session_evicted')).toContain('อุปกรณ์อื่น');
    expect(kruErrorMessage(400, 'no_mistakes')).toContain('เคยตอบผิด');
    expect(kruErrorMessage(400, 'no_daily_questions')).toContain('แผนฝึกวันนี้');
    expect(kruErrorMessage(400, 'invalid_reset_token')).toContain('รหัสผ่านใหม่');
  });
});
