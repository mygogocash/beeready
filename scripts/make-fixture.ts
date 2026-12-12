/**
 * Writes the synthetic fixture packs (content/fixture/packs) from the fixture catalog
 * (content/fixture/catalog.json): one fake question for every question ID the catalog uses, so
 * tests, CI and local development run the real flows without the real question bank.
 *
 *   bun scripts/make-fixture.ts          # (re)write the packs
 *   bun scripts/make-fixture.ts --check  # exit 1 if a committed pack differs from what this writes
 *
 * The catalog keeps the structure the app had when the question bank moved to R2 (exam, subjects,
 * topics, units, placement, one 30-question mock), so question and unit IDs are the same as in
 * the real bank. Nothing else is: every prompt, choice, hint and explanation is generated here, and
 * the right choice comes from a hash of the question ID, not from the real answer key.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  type Catalog,
  type ExamInfo,
  type KeyedPack,
  type KeyedQuestion,
  FIXTURE_EXPLANATION_PREFIX,
  FIXTURE_PROMPT_PREFIX,
  catalogPackPaths,
} from '../packages/shared/src';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(ROOT, 'content/fixture');
const check = process.argv.includes('--check');

const catalog = JSON.parse(readFileSync(join(FIXTURE, 'catalog.json'), 'utf8')) as Catalog;
if (catalog.fixture !== true) throw new Error('content/fixture/catalog.json must say "fixture": true');

const LETTERS = ['ก', 'ข', 'ค', 'ง'];

/** A small stable hash (FNV-1a), so the generated answer key does not depend on anything real. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

function fakeQuestion(id: string, subjectId: string, topicId: string, n: number, withHint: boolean): KeyedQuestion {
  const answerIndex = hash(`beeready-fixture:${id}`) % LETTERS.length;
  const right = LETTERS[answerIndex]!;
  const q: KeyedQuestion = {
    id,
    subjectId,
    topicId,
    prompt: `${FIXTURE_PROMPT_PREFIX} ${id}: ข้อใดคือ **คำตอบสมมติ** ที่ถูกต้อง`,
    choices: LETTERS.map((l) => `คำตอบสมมติ ${l} ของ ${id}`),
    answerIndex,
    explanation: `${FIXTURE_EXPLANATION_PREFIX} ${id}: ข้อนี้ไม่มีเนื้อหาจริง คำตอบที่ถูกคือ ${right}`,
    sample: true,
  };
  // A passage or a table on some questions, so the fixture exercises how they render.
  if (n % 7 === 3) q.passage = `บทความสมมติสำหรับ ${id}: ข้อความนี้มีไว้ทดสอบการแสดงผลของบทความเหนือคำถามเท่านั้น`;
  if (n % 11 === 5) {
    q.table = { caption: `ตารางสมมติของ ${id}`, header: ['รายการ', 'ปีที่ 1', 'ปีที่ 2'], rows: [['ก', '10', '12'], ['ข', '8', '9']] };
  }
  if (withHint && n % 2 === 0) q.hint = `คำใบ้สมมติของ ${id}: ไม่มีเนื้อหาจริง`;
  // Field order as in the packs the admin exports (id, subject, topic, passage, table, prompt, …).
  const { passage, table, hint, ...rest } = q;
  return {
    id: rest.id,
    subjectId: rest.subjectId,
    topicId: rest.topicId,
    ...(passage ? { passage } : {}),
    ...(table ? { table } : {}),
    prompt: rest.prompt,
    choices: rest.choices,
    answerIndex: rest.answerIndex,
    explanation: rest.explanation,
    ...(hint ? { hint } : {}),
    sample: true,
  };
}

/** Mock questions per subject in proportion to the subjects' real question counts (largest remainder). */
function mockLayout(exam: ExamInfo, count: number): { subjectId: string; topicId: string }[] {
  const subjects = exam.subjects ?? [];
  const total = subjects.reduce((n, s) => n + s.questionCount, 0);
  const shares = subjects.map((s, i) => ({ i, exact: (count * s.questionCount) / total }));
  const counts = shares.map((s) => Math.floor(s.exact));
  const order = [...shares].sort((a, b) => b.exact - Math.floor(b.exact) - (a.exact - Math.floor(a.exact)) || a.i - b.i);
  for (let k = 0; counts.reduce((a, b) => a + b, 0) < count; k++) counts[order[k % order.length]!.i]! += 1;
  return subjects.flatMap((s, i) =>
    Array.from({ length: counts[i]! }, (_, j) => ({ subjectId: s.id, topicId: s.topics[j % s.topics.length]!.id })),
  );
}

const packs = new Map<string, KeyedPack>();
for (const exam of catalog.exams) {
  for (const subject of exam.subjects ?? []) {
    const dir = subject.pack.split('/')[2]!;
    const version = Number(/\.v(\d+)\.json$/.exec(subject.pack)![1]);
    const questions = subject.units.flatMap((u) => u.questionIds.map((id) => ({ id, topicId: u.topicIds[0]! })));
    packs.set(subject.pack, {
      id: `${dir}-${subject.id}`,
      version,
      examId: exam.id,
      title: `${subject.title} (ตัวอย่าง)`,
      kind: 'subject',
      subjectId: subject.id,
      sample: true,
      questions: questions.map((q, n) => fakeQuestion(q.id, subject.id, q.topicId, n, true)),
    });
  }
  for (const mock of exam.mocks ?? []) {
    const version = Number(/\.v(\d+)\.json$/.exec(mock.pack)![1]);
    const prefix = mock.id.replace(/^mock-/, 'm');
    const layout = mockLayout(exam, mock.questionCount);
    packs.set(mock.pack, {
      id: mock.id,
      version,
      examId: exam.id,
      title: `${mock.title} (ตัวอย่าง)`,
      kind: 'mock',
      timeLimitSec: mock.minutes * 60,
      sample: true,
      questions: layout.map((l, n) => fakeQuestion(`${prefix}-${String(n + 1).padStart(2, '0')}`, l.subjectId, l.topicId, n, false)),
    });
  }
}

const problems: string[] = [];
for (const path of catalogPackPaths(catalog)) {
  const file = join(FIXTURE, path);
  const text = `${JSON.stringify(packs.get(path), null, 2)}\n`;
  const current = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (current === text) continue;
  if (check) problems.push(`${relative(ROOT, file)} is ${current === null ? 'missing' : 'out of date'}: run \`bun scripts/make-fixture.ts\``);
  else {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    console.log(`wrote ${relative(ROOT, file)}`);
  }
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
if (check) console.log(`fixture packs match the generator (${packs.size} packs)`);
