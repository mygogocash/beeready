import { describe, expect, it } from 'vitest';

import {
  type AnswerKey,
  COMBO_THRESHOLD,
  UnknownQuestionError,
  checkAnswerSet,
  judgeExam,
  nextCombo,
  percent,
  scoreAnswers,
  splitHighlights,
  starsFor,
  stripHighlights,
  xpFor,
} from '../src';

const key = new Map<string, AnswerKey>([
  ['a1', { subjectId: 'analytic', topicId: 'analytic.quant', answerIndex: 2, choices: ['1', '2', '3', '4'] }],
  ['a2', { subjectId: 'analytic', topicId: 'analytic.verbal', answerIndex: 0, choices: ['1', '2', '3', '4'] }],
  ['e1', { subjectId: 'english', topicId: 'english.grammar', answerIndex: 1, choices: ['1', '2', '3', '4'] }],
  ['c1', { subjectId: 'civil', topicId: 'civil.ethics', answerIndex: 3, choices: ['1', '2', '3', '4'] }],
]);

describe('scoreAnswers', () => {
  it('counts correct answers per subject and topic', () => {
    const s = scoreAnswers(key, [
      { questionId: 'a1', choice: 2 },
      { questionId: 'a2', choice: 1 },
      { questionId: 'e1', choice: 1, timeMs: 1234.4 },
      { questionId: 'c1', choice: null },
    ]);
    expect(s.total).toBe(4);
    expect(s.correct).toBe(2);
    expect(s.answered).toBe(3);
    expect(s.pct).toBe(50);
    expect(s.bySubject).toEqual([
      { subjectId: 'analytic', correct: 1, total: 2, pct: 50 },
      { subjectId: 'english', correct: 1, total: 1, pct: 100 },
      { subjectId: 'civil', correct: 0, total: 1, pct: 0 },
    ]);
    expect(s.byTopic.find((t) => t.topicId === 'analytic.verbal')).toEqual({
      topicId: 'analytic.verbal',
      subjectId: 'analytic',
      correct: 0,
      total: 1,
    });
    expect(s.answers[2]!.timeMs).toBe(1234);
  });

  it('treats unanswered questions as wrong and ignores repeated IDs', () => {
    const s = scoreAnswers(key, [
      { questionId: 'a1', choice: null },
      { questionId: 'a1', choice: 2 },
    ]);
    expect(s.total).toBe(1);
    expect(s.correct).toBe(0);
    expect(s.answered).toBe(0);
  });

  it('rejects unknown questions and out-of-range choices', () => {
    expect(() => scoreAnswers(key, [{ questionId: 'nope', choice: 0 }])).toThrow(UnknownQuestionError);
    expect(() => scoreAnswers(key, [{ questionId: 'a1', choice: 4 }])).toThrow(UnknownQuestionError);
    expect(() => scoreAnswers(key, [{ questionId: 'a1', choice: -1 }])).toThrow(UnknownQuestionError);
    expect(() => scoreAnswers(key, [{ questionId: 'a1', choice: 1.5 }])).toThrow(UnknownQuestionError);
  });

  it('clamps answer times', () => {
    const s = scoreAnswers(key, [
      { questionId: 'a1', choice: 2, timeMs: -5 },
      { questionId: 'a2', choice: 0, timeMs: 10 * 60 * 60 * 1000 },
      { questionId: 'e1', choice: 1, timeMs: Number.NaN },
    ]);
    expect(s.answers.map((a) => a.timeMs)).toEqual([0, 3_600_000, 0]);
  });

  it('scores an empty set as 0%', () => {
    expect(scoreAnswers(key, [])).toMatchObject({ total: 0, correct: 0, pct: 0 });
    expect(percent(0, 0)).toBe(0);
    expect(percent(2, 3)).toBe(67);
  });
});

describe('xp, stars and combo', () => {
  it('gives practice XP per correct answer plus a perfect-set bonus', () => {
    expect(xpFor('lesson', { correct: 4, total: 5 })).toBe(40);
    expect(xpFor('lesson', { correct: 5, total: 5 })).toBe(60);
    expect(xpFor('drill', { correct: 3, total: 3 })).toBe(30); // fewer than 5: no bonus
    expect(xpFor('mock', { correct: 20, total: 30 })).toBe(100);
    expect(xpFor('placement', { correct: 7, total: 10 })).toBe(35);
  });

  it('maps accuracy to stars', () => {
    expect([0, 49, 50, 69, 70, 89, 90, 100].map(starsFor)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });

  it('counts combos and resets on a wrong answer', () => {
    let c = 0;
    for (const ok of [true, true, true, true, true]) c = nextCombo(c, ok);
    expect(c).toBe(COMBO_THRESHOLD);
    expect(nextCombo(c, false)).toBe(0);
  });
});

describe('judgeExam', () => {
  const subjects = [
    { id: 'analytic', title: 'คิดวิเคราะห์', passPct: 60 },
    { id: 'english', title: 'อังกฤษ', passPct: 50 },
    { id: 'civil', title: 'ข้าราชการที่ดี', passPct: 60 },
  ];

  it('passes only when every subject reaches its own pass mark', () => {
    const pass = judgeExam(
      {
        pct: 70,
        correct: 21,
        total: 30,
        bySubject: [
          { subjectId: 'analytic', correct: 9, total: 15, pct: 60 },
          { subjectId: 'english', correct: 4, total: 8, pct: 50 },
          { subjectId: 'civil', correct: 5, total: 7, pct: 71 },
        ],
      },
      subjects,
    );
    expect(pass.passed).toBe(true);

    const failOne = judgeExam(
      {
        pct: 80,
        correct: 24,
        total: 30,
        bySubject: [
          { subjectId: 'analytic', correct: 15, total: 15, pct: 100 },
          { subjectId: 'english', correct: 5, total: 8, pct: 63 },
          { subjectId: 'civil', correct: 4, total: 7, pct: 57 },
        ],
      },
      subjects,
    );
    expect(failOne.passed).toBe(false);
    expect(failOne.subjects.map((s) => s.passed)).toEqual([true, true, false]);
  });

  it('fails a subject with no questions answered', () => {
    const r = judgeExam({ pct: 0, correct: 0, total: 0, bySubject: [] }, subjects);
    expect(r.passed).toBe(false);
    expect(r.subjects.every((s) => s.total === 0 && !s.passed)).toBe(true);
  });
});

describe('highlight markup', () => {
  it('splits **key terms** from plain text', () => {
    expect(splitHighlights('ข้อใด**ไม่ใช่**ส่วนราชการ')).toEqual([
      { text: 'ข้อใด', highlight: false },
      { text: 'ไม่ใช่', highlight: true },
      { text: 'ส่วนราชการ', highlight: false },
    ]);
    expect(splitHighlights('no markup')).toEqual([{ text: 'no markup', highlight: false }]);
    expect(stripHighlights('a **b** c **d**')).toBe('a b c d');
  });
});

describe('checkAnswerSet', () => {
  const set = new Set(['q1', 'q2', 'q3']);
  const a = (...ids: string[]) => ids.map((questionId) => ({ questionId }));

  it('accepts exactly the set, in any order', () => {
    expect(checkAnswerSet(a('q3', 'q1', 'q2'), set, 'exact')).toBeNull();
  });
  it('rejects a partial set, which would otherwise score as perfect', () => {
    expect(checkAnswerSet(a('q1'), set, 'exact')).toBe('missing');
    expect(checkAnswerSet(a('q1', 'q2'), set, 'exact')).toBe('missing');
  });
  it('rejects duplicates, unknown questions, empty and oversized sets', () => {
    expect(checkAnswerSet(a('q1', 'q1', 'q2'), set, 'exact')).toBe('duplicate');
    expect(checkAnswerSet(a('q1', 'q2', 'x'), set, 'exact')).toBe('unexpected');
    expect(checkAnswerSet([], set, 'exact')).toBe('empty');
    expect(checkAnswerSet(a('q1', 'q2', 'q3', 'q1'), set, 'exact')).toBe('too_many');
  });
  it('subset mode (drills): 1..max distinct questions of the pool', () => {
    expect(checkAnswerSet(a('q2'), set, 'subset')).toBeNull();
    expect(checkAnswerSet(a('q2', 'q2'), set, 'subset')).toBe('duplicate');
    expect(checkAnswerSet(a('q1', 'q2', 'q3'), set, 'subset', 2)).toBe('too_many');
    expect(checkAnswerSet(a('zz'), set, 'subset')).toBe('unexpected');
  });
});
