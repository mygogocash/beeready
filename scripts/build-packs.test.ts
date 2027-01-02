import { describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { syncPacks } from './build-packs';

function withTempRepo(fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'build-packs-'));
  try {
    mkdirSync(join(root, 'apps/app/public/packs'), { recursive: true });
    mkdirSync(join(root, 'content/packs/exam-a'), { recursive: true });
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const sampleKeyedPack = {
  id: 'pack-a',
  version: 1,
  questions: [
    {
      id: 'q1',
      subjectId: 's1',
      prompt: '1+1?',
      choices: ['1', '2', '3', '4'],
      answerIndex: 1,
      explanation: 'secret',
    },
  ],
};

describe('syncPacks', () => {
  it('handles missing new exam directories during --check without ENOENT', () => {
    withTempRepo((root) => {
      writeFileSync(
        join(root, 'apps/app/public/packs/catalog.v1.json'),
        JSON.stringify({
          exams: [{ id: 'exam-a', subjects: [{ id: 's1', pack: 'packs/exam-a/s1.json' }] }],
        }),
      );
      writeFileSync(join(root, 'content/packs/exam-a/s1.json'), JSON.stringify(sampleKeyedPack));

      const res = syncPacks({ root, check: true });
      expect(res.problems).toHaveLength(1);
      expect(res.problems[0]).toContain('is missing');
    });
  });

  it('detects and removes orphaned packs across removed exam dirs while keeping catalog.v1.json', () => {
    withTempRepo((root) => {
      const catalogPath = join(root, 'apps/app/public/packs/catalog.v1.json');
      writeFileSync(
        catalogPath,
        JSON.stringify({
          exams: [{ id: 'exam-a', subjects: [{ id: 's1', pack: 'packs/exam-a/s1.json' }] }],
        }),
      );
      writeFileSync(join(root, 'content/packs/exam-a/s1.json'), JSON.stringify(sampleKeyedPack));

      const removedDir = join(root, 'apps/app/public/packs/old-exam');
      mkdirSync(removedDir, { recursive: true });
      writeFileSync(join(removedDir, 'stale.json'), '{}');

      const writeRes = syncPacks({ root, check: false });
      expect(writeRes.written).toEqual(['apps/app/public/packs/exam-a/s1.json']);
      expect(writeRes.removed).toEqual(['apps/app/public/packs/old-exam/stale.json']);
      expect(existsSync(removedDir)).toBe(false);
      expect(existsSync(catalogPath)).toBe(true);

      const writtenText = readFileSync(join(root, 'apps/app/public/packs/exam-a/s1.json'), 'utf8');
      expect(writtenText).not.toContain('\n  ');
      const writtenPack = JSON.parse(writtenText);
      expect(writtenPack.questions[0].answerIndex).toBeUndefined();
      expect(writtenPack.questions[0].explanation).toBeUndefined();

      expect(syncPacks({ root, check: true }).problems).toEqual([]);

      writeFileSync(join(root, 'apps/app/public/packs/orphan.json'), '{}');
      const orphanCheck = syncPacks({ root, check: true });
      expect(orphanCheck.problems).toHaveLength(1);
      expect(orphanCheck.problems[0]).toContain('orphan.json');
    });
  });

  it('rejects catalog paths that escape packs/ or contain traversal', () => {
    withTempRepo((root) => {
      for (const badPath of ['../secret.json', 'packs/../secret.json', 'other/s1.json', 'packs/catalog.v1.json', 'packs/a\\b.json', '//etc/passwd.json']) {
        writeFileSync(
          join(root, 'apps/app/public/packs/catalog.v1.json'),
          JSON.stringify({
            exams: [{ id: 'exam-a', subjects: [{ id: 's1', pack: badPath }] }],
          }),
        );
        expect(() => syncPacks({ root, check: false })).toThrow();
      }
    });
  });
});
