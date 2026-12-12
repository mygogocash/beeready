/** Release validation shared by the admin publisher, the Worker and the deploy preflight. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { type Catalog, type KeyedPack, catalogPackPaths, contentProblems, parseCurrentCatalog } from '../src';

const FIXTURE = join(__dirname, '../../../content/fixture');
const catalog = JSON.parse(readFileSync(join(FIXTURE, 'catalog.json'), 'utf8')) as Catalog;
const packs = new Map(catalogPackPaths(catalog).map((path) => [path, JSON.parse(readFileSync(join(FIXTURE, path), 'utf8')) as KeyedPack]));
const analytic = catalog.exams[0]!.subjects!.find((s) => s.id === 'analytic')!;

describe('contentProblems', () => {
  it('accepts the fixture', () => {
    expect(contentProblems(catalog, (path) => packs.get(path), 'keyed')).toEqual([]);
  });

  it("rejects a question moved to another topic of its subject but left in a unit of the old topic", () => {
    const unit = analytic.units[0]!;
    const id = unit.questionIds[0]!;
    const other = analytic.topics.find((t) => !unit.topicIds.includes(t.id))!.id;
    const pack = packs.get(analytic.pack)!;
    const moved = { ...pack, questions: pack.questions.map((q) => (q.id === id ? { ...q, topicId: other } : q)) };
    expect(contentProblems(catalog, (path) => (path === analytic.pack ? moved : packs.get(path)), 'keyed')).toEqual([
      `${unit.id}: question ${id} has topic ${other}, which is not a topic of the unit`,
    ]);
  });
});

describe('parseCurrentCatalog', () => {
  it('reads the live version and the completed releases', () => {
    expect(parseCurrentCatalog({ version: 4, publishedAt: 'x', released: [4, 2, 2] })).toEqual({ version: 4, released: [2, 4] });
    // A pointer written before the list existed releases its own version only.
    expect(parseCurrentCatalog({ version: 2, publishedAt: 'x' })).toEqual({ version: 2, released: [2] });
  });

  it('rejects a malformed pointer', () => {
    for (const value of [null, 'v2', {}, { version: 0 }, { version: 3, released: [2] }, { version: 3, released: [3, 'x'] }, { version: 3, released: 3 }]) {
      expect(parseCurrentCatalog(value), JSON.stringify(value)).toBeNull();
    }
  });
});
