import { describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { DriveImportBundle } from '../packages/shared/src/kru/drive-mapper';
import { KRU_R2_MANIFEST_KEY } from '../packages/shared/src/kru/r2-schema';
import {
  assertSafeBundleOutDir,
  assertValidSlug,
  exportAdminLessonDocs,
  formatBunxCommand,
  r2UploadArgvs,
  uploadBundleArgvs,
} from './import-drive-qbank';

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'import-drive-qbank-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('assertValidSlug', () => {
  it('accepts safe lowercase alphanumeric/hyphen slugs and rejects traversal or invalid names', () => {
    expect(assertValidSlug('a-analysis-1', 'trackId')).toBe('a-analysis-1');
    for (const bad of ['', '../evil', 'a/b', 'Upper', '-leading', 'has space', 'foo.json']) {
      expect(() => assertValidSlug(bad, 'trackId')).toThrow();
    }
  });
});

describe('formatBunxCommand', () => {
  it('uses POSIX single-quote escaping so shell metacharacters cannot expand', () => {
    expect(formatBunxCommand(['wrangler', 'r2', 'object', 'put', 'bucket/key', '--file', "/tmp/$(id)'s file.json"])).toBe(
      "bunx wrangler r2 object put bucket/key --file '/tmp/$(id)'\\''s file.json'",
    );
    expect(formatBunxCommand(['wrangler', ''])).toBe("bunx wrangler ''");
  });
});

describe('r2UploadArgvs', () => {
  it('rejects invalid trackId slugs before constructing file or R2 paths', () => {
    const bundle = {
      manifest: { tracks: [{ id: '../escape' }] },
      tracks: [],
      flashcards: { version: 'v1', flashcards: [] },
    } as unknown as DriveImportBundle;
    expect(() => r2UploadArgvs(bundle, '/tmp/out', 'valid-bucket', true)).toThrow();
  });
});

describe('exportAdminLessonDocs', () => {
  const minimalBundle = {
    manifest: { tracks: [] },
    tracks: [],
    flashcards: { version: 'v1', flashcards: [] },
    lessons: [{ lessonId: 'lesson-1', doc: { id: 'lesson-1', title: 'One' } }],
  } as unknown as DriveImportBundle;

  it('refuses repo root and directories containing package.json', () => {
    const repoRoot = resolve(import.meta.dir, '..');
    withTempDir((outDir) => {
      expect(() => exportAdminLessonDocs(minimalBundle, repoRoot, outDir)).toThrow();
      const pkgDir = join(outDir, 'pkg');
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(join(pkgDir, 'package.json'), '{}');
      expect(() => exportAdminLessonDocs(minimalBundle, pkgDir, outDir)).toThrow();
    });
  });

  it('only deletes slug-named *.json files and preserves non-slug json files', () => {
    withTempDir((dir) => {
      const target = join(dir, 'admin-lessons');
      const outDir = join(dir, 'r2');
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, 'old-lesson.json'), '{}');
      writeFileSync(join(target, 'catalog.v1.json'), '{"keep":true}');
      writeFileSync(join(target, 'keep_underscore.json'), '{"keep":true}');

      exportAdminLessonDocs(minimalBundle, target, outDir);

      expect(existsSync(join(target, 'old-lesson.json'))).toBe(false);
      expect(existsSync(join(target, 'lesson-1.json'))).toBe(true);
      expect(readFileSync(join(target, 'catalog.v1.json'), 'utf8')).toBe('{"keep":true}');
      expect(readFileSync(join(target, 'keep_underscore.json'), 'utf8')).toBe('{"keep":true}');
    });
  });
});

describe('uploadBundleArgvs', () => {
  const makeArgv = (key: string) => ['wrangler', 'r2', 'object', 'put', `my-bucket/${key}`, '--file', key];

  it('uploads independent objects with bounded concurrency and publishes manifest.json strictly last', async () => {
    const keys = ['tracks/a.json', 'tracks/b.json', 'tracks/c.json', 'tracks/d.json', 'tracks/e.json', 'tracks/f.json', 'flashcards.json', KRU_R2_MANIFEST_KEY];
    const argvs = keys.map(makeArgv);
    let inFlight = 0;
    let maxInFlight = 0;
    const finished: string[] = [];
    let manifestStartedWhileOthersRunning = false;

    await uploadBundleArgvs(
      argvs,
      async (argv) => {
        const key = argv[4]!.replace('my-bucket/', '');
        if (key === KRU_R2_MANIFEST_KEY && (inFlight > 0 || finished.length !== keys.length - 1)) {
          manifestStartedWhileOthersRunning = true;
        }
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 15));
        inFlight -= 1;
        finished.push(key);
      },
      4,
    );

    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(manifestStartedWhileOthersRunning).toBe(false);
    expect(finished[finished.length - 1]).toBe(KRU_R2_MANIFEST_KEY);
  });

  it('does not upload manifest.json when an independent upload fails', async () => {
    const argvs = [makeArgv('tracks/a.json'), makeArgv('tracks/b.json'), makeArgv(KRU_R2_MANIFEST_KEY)];
    const seen: string[] = [];
    await expect(
      uploadBundleArgvs(
        argvs,
        async (argv) => {
          const key = argv[4]!.replace('my-bucket/', '');
          seen.push(key);
          if (key === 'tracks/a.json') throw new Error('boom');
        },
        2,
      ),
    ).rejects.toThrow('boom');
    expect(seen).not.toContain(KRU_R2_MANIFEST_KEY);
  });
});

describe('assertSafeBundleOutDir', () => {
  it('refuses repo root, package.json directories, and tracked repository top-level directories', () => {
    const repoRoot = resolve(import.meta.dir, '..');
    expect(() => assertSafeBundleOutDir(repoRoot, '--out')).toThrow();
    expect(() => assertSafeBundleOutDir(join(repoRoot, 'apps/app'), '--out')).toThrow(/package\.json/);
    for (const dir of ['docs/tmp', 'content/tmp', 'apps/app/src', 'scripts/out', 'e2e/out', 'tools/out', 'measurements/out']) {
      expect(() => assertSafeBundleOutDir(join(repoRoot, dir), '--out')).toThrow(/tracked repository directory/);
    }
    expect(assertSafeBundleOutDir(join(repoRoot, '.cache/kru-r2'), '--out')).toBe(join(repoRoot, '.cache/kru-r2'));
  });
});

describe('CLI --seed-local and --upload dry-run verification gates', () => {
  it('writes compact JSON and refuses --seed-local and --upload dry-run when verification fails', () => {
    const scriptPath = resolve(import.meta.dir, 'import-drive-qbank.ts');
    withTempDir((dir) => {
      const gen = spawnSync('bun', ['run', scriptPath, '--fixture', '--out', dir], { encoding: 'utf8' });
      expect(gen.status).toBe(0);

      const manifestPath = join(dir, 'manifest.json');
      const manifestRaw = readFileSync(manifestPath, 'utf8');
      expect(manifestRaw).not.toContain('\n  ');
      const manifest = JSON.parse(manifestRaw);
      manifest.totalQuestions = 999999;
      writeFileSync(manifestPath, JSON.stringify(manifest));

      const seed = spawnSync('bun', ['run', scriptPath, '--seed-local', '--out', dir], { encoding: 'utf8' });
      expect(seed.status).toBe(1);
      expect(seed.stderr).toContain('Refusing local seed: verification failed');

      const uploadDry = spawnSync('bun', ['run', scriptPath, '--upload', '--bucket', 'valid-bucket', '--out', dir], { encoding: 'utf8' });
      expect(uploadDry.status).toBe(1);
      expect(uploadDry.stderr).toContain('Refusing remote upload: verification failed');
      expect(uploadDry.stdout).not.toContain('DRY RUN');
    });
  });
});
