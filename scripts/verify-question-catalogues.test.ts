import { describe, expect, it } from 'bun:test';
import { resolve } from 'node:path';
import {
  type CatalogueFile,
  evalSafeArithmetic,
  loadCataloguesFromDir,
  validateAllCatalogues,
} from './verify-question-catalogues';

function makeBaseCatalogue(overrides: Partial<CatalogueFile> = {}): CatalogueFile {
  return {
    schemaVersion: 1,
    catalogueId: 'test-cat',
    title: 'Test Catalogue',
    subjectId: 'a-analysis',
    partId: 'a',
    description: 'Minimal valid synthetic catalogue for tests',
    sourcePolicy: '100% synthetic test fixture',
    rulesCovered: [1, 2, 7, 8, 9],
    methods: [
      {
        id: 't-m01',
        name: 'Add constant',
        category: 'difference',
        pattern: 'a + d',
        whenToUse: 'Constant step',
        commonMistakes: ['off by one'],
      },
    ],
    questions: [0, 1, 2, 3].map((ansIdx) => {
      const correctVal = 10 + ansIdx * 2;
      const choices = ['1', '2', '3', '4'];
      choices[ansIdx] = String(correctVal);
      const distractors = [0, 1, 2, 3]
        .filter((i) => i !== ansIdx)
        .map((i) => ({
          choiceIndex: i,
          mistakeType: `mistake-${i}`,
          mistakeReason: `Real error reason ${i}`,
        }));
      return {
        id: `t-0${ansIdx + 1}`,
        kind: 'single',
        methodIds: ['t-m01'],
        subjectId: 'a-analysis',
        topicId: 'a-analysis-series',
        lessonIds: ['a-an-series'],
        prompt: `Synthetic question ${ansIdx + 1}: compute ${correctVal - 2} + 2`,
        choices,
        answerIndex: ansIdx,
        distractors,
        explanation: `Because ${correctVal - 2} + 2 = ${correctVal}`,
        steps: ['Add 2'],
        verify: {
          type: 'expr',
          expr: `${correctVal - 2} + 2`,
          expectedNumber: correctVal,
          formulaNote: 'Direct addition',
        },
      };
    }),
    ...overrides,
  };
}

describe('evalSafeArithmetic', () => {
  it('evaluates nested arithmetic, decimals, and powers with right-associativity', () => {
    expect(evalSafeArithmetic('1 / (1/6 + 1/12)')).toBeCloseTo(4, 10);
    expect(evalSafeArithmetic('800 * 1.25 * 0.9')).toBeCloseTo(900, 10);
    expect(evalSafeArithmetic('2 ^ 3 ^ 2')).toBe(512);
    expect(evalSafeArithmetic('-5 + 12')).toBe(7);
  });

  it('rejects unsupported syntax and division by zero', () => {
    expect(() => evalSafeArithmetic('process.exit(1)')).toThrow();
    expect(() => evalSafeArithmetic('10 / (5 - 5)')).toThrow();
  });
});

describe('validateAllCatalogues', () => {
  it('passes for the real repo catalogues in docs/question-logic', () => {
    const dir = resolve(import.meta.dir, '../docs/question-logic');
    const catalogues = loadCataloguesFromDir(dir);
    const result = validateAllCatalogues(catalogues);
    expect(result.issues).toEqual([]);
    expect(result.summaries.length).toBe(6);
  });

  it('passes for a balanced valid synthetic catalogue', () => {
    const result = validateAllCatalogues([makeBaseCatalogue()]);
    expect(result.issues).toEqual([]);
  });

  it('catches duplicate stems and duplicate choices', () => {
    const cat = makeBaseCatalogue();
    cat.questions[1].prompt = cat.questions[0].prompt;
    cat.questions[2].choices = ['5', '5', '3', '4'];
    const result = validateAllCatalogues([cat]);
    const codes = result.issues.map((i) => i.code);
    expect(codes).toContain('duplicate-prompt');
    expect(codes).toContain('duplicate-choice');
  });

  it('catches missing mistake labels on distractors', () => {
    const cat = makeBaseCatalogue();
    cat.questions[0].distractors[0].mistakeType = '';
    cat.questions[0].distractors[1].mistakeReason = '   ';
    const result = validateAllCatalogues([cat]);
    const codes = result.issues.map((i) => i.code);
    expect(codes).toContain('missing-mistake-type');
    expect(codes).toContain('missing-mistake-reason');
  });

  it('catches wrong answer math against verify.expr', () => {
    const cat = makeBaseCatalogue();
    cat.questions[0].verify = {
      type: 'expr',
      expr: '8 + 2',
      expectedNumber: 99,
      formulaNote: 'Intentionally wrong expected value',
    };
    const result = validateAllCatalogues([cat]);
    expect(result.issues.some((i) => i.code === 'verify-math-mismatch')).toBe(true);
  });

  it('catches unbalanced answer positions across ก/ข/ค/ง', () => {
    const cat = makeBaseCatalogue();
    cat.questions[1].answerIndex = 0;
    cat.questions[1].distractors = [1, 2, 3].map((i) => ({
      choiceIndex: i,
      mistakeType: `m-${i}`,
      mistakeReason: `r-${i}`,
    }));
    cat.questions[1].choices = ['12', '2', '3', '4'];
    const result = validateAllCatalogues([cat]);
    expect(result.issues.some((i) => i.code === 'unbalanced-answers')).toBe(true);
  });

  it('catches leftover tool text markers', () => {
    const cat = makeBaseCatalogue();
    cat.questions[0].explanation = 'TODO: write proper explanation later';
    cat.questions[1].prompt = 'Compute {{value}} + 2';
    const result = validateAllCatalogues([cat]);
    const toolIssues = result.issues.filter((i) => i.code === 'tool-marker');
    expect(toolIssues.length).toBe(2);
  });
});
