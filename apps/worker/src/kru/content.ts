/**
 * ครูผู้ช่วย content with its answer key (content/kru), bundled into the Worker only. The browser
 * never downloads these files: it gets lessons and set questions from /api/kru with the answer
 * fields removed (publicQuestion), and the server scores every quiz and set.
 *
 * All questions are original samples (sample: true) until editors replace them.
 */
import {
  KRU_CATALOG,
  type KeyedQuestion,
  type KruLessonInfo,
  type KruPartId,
  type KruSetInfo,
  type LessonDoc,
  PUBLIC_QUESTION_FIELDS,
  type Question,
  kruLesson,
  kruSet,
  kruSubject,
  validateLesson,
} from '@beeready/shared';

import { withSetting } from './settings';
import analysisJson from '../../../../content/kru/questions/a-analysis.json';
import englishJson from '../../../../content/kru/questions/a-english.json';
import teacherJson from '../../../../content/kru/questions/a-teacher.json';
import setsJson from '../../../../content/kru/sets.json';
import mathLesson from '../../../../content/kru/lessons/a-an-math.json';
import equationLesson from '../../../../content/kru/lessons/a-an-equation.json';
import fractionLesson from '../../../../content/kru/lessons/a-an-fraction.json';
import conditionsLesson from '../../../../content/kru/lessons/a-an-conditions.json';
import ineqLesson from '../../../../content/kru/lessons/a-an-ineq.json';
import tablesLesson from '../../../../content/kru/lessons/a-an-tables.json';
import logicLesson from '../../../../content/kru/lessons/a-an-logic.json';
import summaryLesson from '../../../../content/kru/lessons/a-an-summary.json';
import lawLesson from '../../../../content/kru/lessons/a-gt-law.json';
import ethicsLesson from '../../../../content/kru/lessons/a-gt-ethics.json';
import rulesLesson from '../../../../content/kru/lessons/a-gt-rules.json';
import readingLesson from '../../../../content/kru/lessons/a-en-reading.json';
import vocabLesson from '../../../../content/kru/lessons/a-en-vocab.json';
import writingLesson from '../../../../content/kru/lessons/a-en-writing.json';
import conversationLesson from '../../../../content/kru/lessons/a-en-conversation.json';
import adminLesson from '../../../../content/kru/lessons/a-gt-admin.json';
import governanceLesson from '../../../../content/kru/lessons/a-gt-governance.json';
import procedureLesson from '../../../../content/kru/lessons/a-gt-procedure.json';
import conductLesson from '../../../../content/kru/lessons/a-gt-conduct.json';
import currentLesson from '../../../../content/kru/lessons/a-gt-current.json';
import seriesLesson from '../../../../content/kru/lessons/a-an-series.json';
import grammarLesson from '../../../../content/kru/lessons/a-en-grammar.json';

export const catalog = KRU_CATALOG;

interface QuestionFile {
  id: string;
  questions: KeyedQuestion[];
}

const QUESTION_FILES = [analysisJson, englishJson, teacherJson] as unknown as QuestionFile[];

function lazyReadonlyMap<K, V>(get: () => ReadonlyMap<K, V>): ReadonlyMap<K, V> {
  return new Proxy(new Map<K, V>(), {
    get(_target, prop) {
      const real = get();
      const val = Reflect.get(real, prop, real);
      return typeof val === 'function' ? val.bind(real) : val;
    },
    has(_target, prop) {
      return Reflect.has(get(), prop);
    },
  });
}

function lazyReadonlyRecord<T extends Record<string, unknown>>(get: () => T): Readonly<T> {
  return new Proxy({} as T, {
    get(_target, prop) {
      return Reflect.get(get(), prop);
    },
    has(_target, prop) {
      return Reflect.has(get(), prop);
    },
    ownKeys() {
      return Reflect.ownKeys(get());
    },
    getOwnPropertyDescriptor(_target, prop) {
      const desc = Object.getOwnPropertyDescriptor(get(), prop);
      return desc ? { ...desc, configurable: true } : undefined;
    },
  });
}

let kruQuestionsCache: Map<string, KeyedQuestion> | null = null;
let lessonsCache: Record<string, LessonDoc> | null = null;

function getKruQuestions(): ReadonlyMap<string, KeyedQuestion> {
  if (!kruQuestionsCache) {
    const map = new Map<string, KeyedQuestion>();
    for (const f of QUESTION_FILES) {
      for (const q of f.questions) map.set(q.id, q);
    }
    kruQuestionsCache = map;
  }
  return kruQuestionsCache;
}

function getLessons(): Readonly<Record<string, LessonDoc>> {
  if (!lessonsCache) {
    const docs = [
      grammarLesson,
      seriesLesson,
      mathLesson,
      equationLesson,
      fractionLesson,
      conditionsLesson,
      ineqLesson,
      tablesLesson,
      logicLesson,
      summaryLesson,
      lawLesson,
      ethicsLesson,
      rulesLesson,
      adminLesson,
      governanceLesson,
      procedureLesson,
      conductLesson,
      readingLesson,
      vocabLesson,
      conversationLesson,
      writingLesson,
      currentLesson,
    ] as unknown as LessonDoc[];
    const rec: Record<string, LessonDoc> = {};
    for (const l of docs) rec[l.id] = l;
    lessonsCache = rec;
  }
  return lessonsCache;
}

export const kruQuestions: ReadonlyMap<string, KeyedQuestion> = lazyReadonlyMap(getKruQuestions);

export const LESSONS: Readonly<Record<string, LessonDoc>> = lazyReadonlyRecord(getLessons);

const SETS = (setsJson as { sets: Record<string, string[]> }).sets;

/** A question as the browser may see it: no answer, no explanation. */
export function publicQuestion(q: KeyedQuestion): Question {
  const out: Record<string, unknown> = {};
  for (const f of PUBLIC_QUESTION_FIELDS) if (q[f] !== undefined) out[f] = q[f];
  return out as unknown as Question;
}

export function partOfSubject(subjectId: string): KruPartId | undefined {
  return kruSubject(catalog, subjectId)?.partId;
}

export function lessonContent(lessonId: string): { info: KruLessonInfo; doc: LessonDoc } | undefined {
  const info = kruLesson(catalog, lessonId);
  const doc = getLessons()[lessonId];
  return info && doc && info.ready ? { info, doc } : undefined;
}

export function setContent(setId: string): { info: KruSetInfo; questionIds: string[] } | undefined {
  const info = kruSet(catalog, setId);
  const questionIds = SETS[setId];
  return info && questionIds ? { info: withSetting(info), questionIds } : undefined;
}

export function bundledSetQuestionIds(setId: string): string[] | undefined {
  return SETS[setId];
}

/** Problems in the bundled content (empty when fine). Checked by the tests. */
export function validateKruContent(): string[] {
  const errors: string[] = [];
  const questions = getKruQuestions();
  const lessons = getLessons();
  for (const q of questions.values()) {
    const s = kruSubject(catalog, q.subjectId);
    if (!s) errors.push(`${q.id}: unknown subject ${q.subjectId}`);
    else if (!s.topics.some((t) => t.id === q.topicId)) errors.push(`${q.id}: topic ${q.topicId} not in ${q.subjectId}`);
    if (!(q.answerIndex >= 0 && q.answerIndex < q.choices.length)) errors.push(`${q.id}: answerIndex out of range`);
    if (!q.explanation?.trim()) errors.push(`${q.id}: no explanation`);
  }
  for (const [setId, ids] of Object.entries(SETS)) {
    const info = kruSet(catalog, setId);
    if (!info) {
      errors.push(`sets.json: ${setId} is not in the catalog`);
      continue;
    }
    if (ids.length !== info.questionCount) errors.push(`${setId}: ${ids.length} questions, catalog says ${info.questionCount}`);
    if (new Set(ids).size !== ids.length) errors.push(`${setId}: repeats a question`);
    for (const id of ids) {
      const q = questions.get(id);
      if (!q) errors.push(`${setId}: unknown question ${id}`);
      else if (partOfSubject(q.subjectId) !== info.partId) errors.push(`${setId}: ${id} is from another part`);
      else if (info.kind === 'subject' && q.subjectId !== info.subjectId) errors.push(`${setId}: ${id} is from another subject`);
    }
  }
  for (const set of catalog.sets) if (!SETS[set.id]) errors.push(`${set.id}: no questions in sets.json`);
  for (const lesson of catalog.lessons) {
    const doc = lessons[lesson.id];
    if (lesson.ready !== !!doc) errors.push(`${lesson.id}: ready is ${lesson.ready} but text ${doc ? 'exists' : 'is missing'}`);
    if (!doc) continue;
    for (const e of validateLesson(doc)) errors.push(`${lesson.id}: ${e}`);
    for (const id of doc.quiz) {
      const q = questions.get(id);
      if (!q) errors.push(`${lesson.id}: unknown quiz question ${id}`);
      else if (q.subjectId !== lesson.subjectId) errors.push(`${lesson.id}: quiz question ${id} is from another subject`);
    }
    if (doc.practiceSetId && !kruSet(catalog, doc.practiceSetId)) errors.push(`${lesson.id}: unknown practice set ${doc.practiceSetId}`);
    if (doc.nextLessonId && !kruLesson(catalog, doc.nextLessonId)) errors.push(`${lesson.id}: unknown next lesson ${doc.nextLessonId}`);
  }
  return errors;
}
