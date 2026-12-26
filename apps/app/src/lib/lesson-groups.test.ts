// @ts-nocheck
import { describe, expect, test } from 'bun:test';

import { lessonForWeakest, nextLesson, splitLessons } from './lesson-groups';

const lesson = (id, order, extra = {}) => ({ id, partId: 'a', subjectId: 's', order, title: id, description: '', topicIds: [`t-${id}`], ready: true, ...extra });
const LESSONS = [
  lesson('two', 2),
  lesson('book', 30, { tier: 'textbook' }),
  lesson('pre1', 21, { tier: 'prestudy' }),
  lesson('pre0', 20, { tier: 'prestudy' }),
  lesson('one', 1),
];

describe('splitLessons', () => {
  test('counts lessons and reading aids apart, with the read-first file picked out', () => {
    const { first, main, extras } = splitLessons(LESSONS);
    expect(main.map((l) => l.id)).toEqual(['one', 'two']);
    expect(extras.map((l) => l.id)).toEqual(['pre0', 'pre1', 'book']);
    expect(first.id).toBe('pre0');
  });
  test('no read-first file outside ภาค ก', () => {
    expect(splitLessons([lesson('x', 1, { partId: 'b', tier: 'prestudy' })]).first).toBeNull();
  });
});

describe('nextLesson', () => {
  test('read-first file, then the lessons in order, then nothing', () => {
    expect(nextLesson(LESSONS, () => false).id).toBe('pre0');
    expect(nextLesson(LESSONS, (id) => id === 'pre0').id).toBe('one');
    expect(nextLesson(LESSONS, () => true)).toBeNull();
  });
});

describe('lessonForWeakest', () => {
  test('the topic with the lowest share right; a tie goes to the bigger topic', () => {
    const topics = [
      { topicId: 't-one', correct: 1, total: 4 },
      { topicId: 't-two', correct: 2, total: 8 },
    ];
    expect(lessonForWeakest(topics, LESSONS).lesson.id).toBe('two');
  });
  test('skips a topic without its own lesson, and perfect topics', () => {
    const topics = [
      { topicId: 't-book', correct: 0, total: 5 },
      { topicId: 't-one', correct: 5, total: 5 },
    ];
    expect(lessonForWeakest(topics, LESSONS)).toBeNull();
  });
});
