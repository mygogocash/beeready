import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  SafetyGuardError,
  assertIgnoredOutputDir,
  buildChapterIndex,
  formatPageBlock,
  groupPhotoFiles,
  mapWithConcurrency,
  naturalCompare,
  parseSplitRanges,
  parseVisionBatchOutput,
  runCommandAsync,
  runVisionBatchAsync,
  runVisionBatchWithFallback,
  writeFileAtomic,
} from './book-ocr';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initTempGitRepo(): string {
  const repo = makeTempDir('book-ocr-repo-');
  const res = spawnSync('git', ['init', '-q'], { cwd: repo, encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`git init failed: ${res.stderr}`);
  }
  return repo;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('naturalCompare', () => {
  test('sorts IMG_1, IMG_2, IMG_10 numerically', () => {
    const input = ['IMG_10.HEIC', 'IMG_2.HEIC', 'IMG_1.HEIC', 'IMG_20.HEIC', 'IMG_03.HEIC'];
    expect([...input].sort(naturalCompare)).toEqual([
      'IMG_1.HEIC',
      'IMG_2.HEIC',
      'IMG_03.HEIC',
      'IMG_10.HEIC',
      'IMG_20.HEIC',
    ]);
  });

  test('handles case-insensitivity and large numeric tokens deterministically', () => {
    const input = ['img_202612190000000002.jpg', 'IMG_202612190000000001.jpg', 'img_2.jpg'];
    expect([...input].sort(naturalCompare)).toEqual([
      'img_2.jpg',
      'IMG_202612190000000001.jpg',
      'img_202612190000000002.jpg',
    ]);
  });
});

describe('assertIgnoredOutputDir', () => {
  test('rejects an unignored directory inside a git repo with exitCode 2 and bilingual guidance', () => {
    const repo = initTempGitRepo();
    const unignored = join(repo, 'raw-scans');
    mkdirSync(unignored, { recursive: true });

    let caught: unknown;
    try {
      assertIgnoredOutputDir(unignored);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(SafetyGuardError);
    const guardError = caught as SafetyGuardError;
    expect(guardError.exitCode).toBe(2);
    expect(guardError.message).toContain('.git/info/exclude');
    expect(guardError.message).toContain('ไม่อนุญาต');
  });

  test('allows an excluded directory even before it exists on disk', () => {
    const repo = initTempGitRepo();
    const excludeFile = join(repo, '.git', 'info', 'exclude');
    appendFileSync(excludeFile, '\n.book-scans/\n', 'utf8');

    const ignoredOut = join(repo, '.book-scans', 'ocr');
    const result = assertIgnoredOutputDir(ignoredOut);
    expect(result.ok).toBe(true);
    expect(result.insideGitRepo).toBe(true);
    expect(result.resolvedPath).toBe(join(realpathSync(repo), '.book-scans', 'ocr'));
  });

  test('rejects forbidden tracked areas like docs/, content/, tools/, e2e/, and measurements/ even if ignored', () => {
    const repo = initTempGitRepo();
    const excludeFile = join(repo, '.git', 'info', 'exclude');
    appendFileSync(excludeFile, '\ndocs/\ncontent/\ntools/\ne2e/\nmeasurements/\n', 'utf8');

    for (const bad of ['docs/question-logic', 'content/ocr', 'tools/ocr', 'e2e/ocr', 'measurements/ocr']) {
      expect(() => assertIgnoredOutputDir(join(repo, bad))).toThrow(SafetyGuardError);
    }
  });

  test('refuses --skip-safety-check inside a git repo', () => {
    const repo = initTempGitRepo();
    expect(() =>
      assertIgnoredOutputDir(join(repo, 'raw-scans'), { skipSafetyCheck: true }),
    ).toThrow(SafetyGuardError);
  });

  test('allows temp paths outside any git repository', () => {
    const outside = makeTempDir('book-ocr-outside-');
    const result = assertIgnoredOutputDir(outside, { skipSafetyCheck: true });
    expect(result.ok).toBe(true);
    expect(result.insideGitRepo).toBe(false);
    expect(result.repoRoot).toBeNull();
  });
});

describe('groupPhotoFiles & parseSplitRanges', () => {
  test('groups a flat 404-photo folder into one book in natural order', () => {
    const files = Array.from({ length: 404 }, (_, i) => `IMG_${404 - i}.HEIC`);
    files.push('.DS_Store', 'notes.txt', '._IMG_1.HEIC');

    const groups = groupPhotoFiles(files, { bookName: 'Folder 1 Scans' });
    expect(groups).toHaveLength(1);
    expect(groups[0].book).toBe('Folder-1-Scans');
    expect(groups[0].files).toHaveLength(404);
    expect(groups[0].files[0]).toBe('IMG_1.HEIC');
    expect(groups[0].files[9]).toBe('IMG_10.HEIC');
    expect(groups[0].files[403]).toBe('IMG_404.HEIC');
  });

  test('splits a flat folder using 1-based inclusive --split-ranges', () => {
    const files = Array.from({ length: 404 }, (_, i) => `IMG_${i + 1}.jpg`);
    const ranges = parseSplitRanges('part-a:1-150,part-b:151-404');

    const groups = groupPhotoFiles(files, { splitRanges: ranges });
    expect(groups.map((g) => [g.book, g.files.length, g.files[0], g.files.at(-1)])).toEqual([
      ['part-a', 150, 'IMG_1.jpg', 'IMG_150.jpg'],
      ['part-b', 254, 'IMG_151.jpg', 'IMG_404.jpg'],
    ]);
  });

  test('rejects invalid or overlapping split ranges', () => {
    expect(() => parseSplitRanges('bad-spec')).toThrow();
    expect(() => parseSplitRanges('a:10-5')).toThrow();
    expect(() => parseSplitRanges('a:1-100,b:100-200')).toThrow();
    expect(() => parseSplitRanges('a:1-100,a:101-200')).toThrow();
  });

  test('groups subfolder-per-book layouts separately', () => {
    const files = [
      'book-b/IMG_10.HEIC',
      'book-b/IMG_2.HEIC',
      'book-a/IMG_1.png',
      'book-a/.DS_Store',
      '__MACOSX/book-a/._IMG_1.png',
    ];

    const groups = groupPhotoFiles(files);
    expect(groups).toEqual([
      { book: 'book-a', files: ['book-a/IMG_1.png'] },
      { book: 'book-b', files: ['book-b/IMG_2.HEIC', 'book-b/IMG_10.HEIC'] },
    ]);
  });

  test('disambiguates colliding root photo slug against subfolder book names', () => {
    const files = ['root/IMG_1.jpg', 'root-2/IMG_2.jpg', 'loose.jpg'];
    expect(groupPhotoFiles(files)).toEqual([
      { book: 'root', files: ['root/IMG_1.jpg'] },
      { book: 'root-2', files: ['root-2/IMG_2.jpg'] },
      { book: 'root-3', files: ['loose.jpg'] },
    ]);

    expect(groupPhotoFiles(['alpha/1.jpg', '2.jpg'], { bookName: 'alpha' })).toEqual([
      { book: 'alpha', files: ['alpha/1.jpg'] },
      { book: 'alpha-2', files: ['2.jpg'] },
    ]);
  });
});

describe('mapWithConcurrency', () => {
  test('bounds concurrency and preserves input order', async () => {
    const items = [40, 5, 30, 10, 20, 1];
    let inFlight = 0;
    let maxInFlight = 0;
    const out = await mapWithConcurrency(items, 3, async (delay, idx) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, delay));
      inFlight -= 1;
      return `page-${idx + 1}`;
    });
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(out).toEqual(['page-1', 'page-2', 'page-3', 'page-4', 'page-5', 'page-6']);
  });

  test('stops scheduling new items and propagates the first error', async () => {
    const started: number[] = [];
    await expect(
      mapWithConcurrency([0, 1, 2, 3, 4], 2, async (item) => {
        started.push(item);
        if (item === 0) throw new Error('ocr-fail');
        await new Promise((r) => setTimeout(r, 15));
        return item;
      }),
    ).rejects.toThrow('ocr-fail');
    expect(started.length).toBeLessThanOrEqual(2);
  });
});

describe('formatPageBlock', () => {
  test('renders exact page marker and normalizes CRLF line endings', () => {
    const block = formatPageBlock(12, 'folder/IMG_0012.HEIC', 'Line one\r\nLine two   \n\n');
    expect(block).toBe('=== PAGE 12 (IMG_0012.HEIC) ===\nLine one\nLine two\n');
  });
});

describe('buildChapterIndex', () => {
  test('extracts Thai/English chapter and section headings while skipping question/choice lines', () => {
    const index = buildChapterIndex(
      'sample-book',
      [
        {
          page: 1,
          filename: 'IMG_1.HEIC',
          text: 'สารบัญ\nบทที่ 1 แนวคิดพื้นฐาน\nข้อ 1. คำถามตัวอย่าง?',
        },
        {
          page: 2,
          filename: 'IMG_2.HEIC',
          text: 'ก. ตัวเลือกหนึ่ง\nตอนที่ 2 วิธีคิดเชิงระบบ\n1.2 การจำแนกรูปแบบ\nข้อความปกติทั่วไป',
        },
        {
          page: 3,
          filename: 'IMG_3.HEIC',
          text: 'บทที่ ๒ กรณีศึกษา\nChapter 3 Summary\nUnit 4 Practice',
        },
      ],
      '2026-01-01T00:00:00.000Z',
    );

    expect(index.book).toBe('sample-book');
    expect(index.pageCount).toBe(3);
    expect(index.headings.map((h) => [h.page, h.filename, h.kind, h.heading])).toEqual([
      [1, 'IMG_1.HEIC', 'toc', 'สารบัญ'],
      [1, 'IMG_1.HEIC', 'chapter', 'บทที่ 1 แนวคิดพื้นฐาน'],
      [2, 'IMG_2.HEIC', 'part', 'ตอนที่ 2 วิธีคิดเชิงระบบ'],
      [2, 'IMG_2.HEIC', 'numbered', '1.2 การจำแนกรูปแบบ'],
      [3, 'IMG_3.HEIC', 'chapter', 'บทที่ ๒ กรณีศึกษา'],
      [3, 'IMG_3.HEIC', 'chapter', 'Chapter 3 Summary'],
      [3, 'IMG_3.HEIC', 'unit', 'Unit 4 Practice'],
    ]);
  });
});

describe('CLI safety guard & dry-run', () => {
  const scriptPath = resolve(import.meta.dir, 'book-ocr.ts');

  test('CLI exits with code 2 for unignored repo directory', () => {
    const repo = initTempGitRepo();
    const rawDir = join(repo, 'raw-scans');
    mkdirSync(rawDir, { recursive: true });
    writeFileSync(join(rawDir, 'IMG_1.jpg'), '');

    const res = spawnSync('bun', ['run', scriptPath, '--in', rawDir, '--out', join(repo, 'out'), '--dry-run'], {
      cwd: repo,
      encoding: 'utf8',
    });

    expect(res.status).toBe(2);
    expect(res.stderr).toContain('.git/info/exclude');
  });

  test('CLI --dry-run succeeds for excluded .book-scans/ and writes no outputs', () => {
    const repo = initTempGitRepo();
    appendFileSync(join(repo, '.git', 'info', 'exclude'), '\n.book-scans/\n', 'utf8');
    const rawDir = join(repo, '.book-scans', 'raw');
    const outDir = join(repo, '.book-scans', 'ocr');
    mkdirSync(rawDir, { recursive: true });
    writeFileSync(join(rawDir, 'IMG_1.HEIC'), '');
    writeFileSync(join(rawDir, 'IMG_2.jpg'), '');

    const res = spawnSync(
      'bun',
      ['run', scriptPath, '--in', rawDir, '--out', outDir, '--book-name', 'test-vol', '--dry-run'],
      {
        cwd: repo,
        encoding: 'utf8',
      },
    );

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('book "test-vol": 2 pages');
    expect(existsSync(outDir)).toBe(false);
  });
});

describe('writeFileAtomic & runCommandAsync', () => {
  test('writeFileAtomic writes target cleanly without leaving temp files', () => {
    const dir = makeTempDir('book-ocr-atomic-');
    const target = join(dir, 'out.txt');
    writeFileAtomic(target, 'first\n');
    writeFileAtomic(target, 'second\n');
    expect(Bun.file(target).size).toBe(7);
    const { readdirSync } = require('node:fs') as typeof import('node:fs');
    expect(readdirSync(dir)).toEqual(['out.txt']);
  });

  test('runCommandAsync enforces timeout and rejects slow commands', async () => {
    await expect(
      runCommandAsync('bun', ['-e', 'setTimeout(() => {}, 5000)'], 'slow cmd', 100),
    ).rejects.toThrow(/timed out/i);
  });
});

describe('Vision batch OCR (--batch-stdin) & fallback', () => {
  test('parseVisionBatchOutput parses NDJSON with Thai text and validates expected paths', () => {
    const raw = [
      JSON.stringify({ path: '/scans/p1.jpg', text: 'บทที่ 1 บทนำ', error: null }),
      '',
      JSON.stringify({ path: '/scans/p2.jpg', text: '', error: 'File not found' }),
    ].join('\r\n');
    const parsed = parseVisionBatchOutput(raw, ['/scans/p1.jpg', '/scans/p2.jpg']);
    expect(parsed.get('/scans/p1.jpg')).toEqual({ path: '/scans/p1.jpg', text: 'บทที่ 1 บทนำ', error: null });
    expect(parsed.get('/scans/p2.jpg')).toEqual({ path: '/scans/p2.jpg', text: '', error: 'File not found' });

    expect(() => parseVisionBatchOutput('not-json', ['/scans/p1.jpg'])).toThrow(/Invalid Vision batch JSON/);
    expect(() => parseVisionBatchOutput(JSON.stringify({ path: '/scans/p1.jpg', text: 'ok', error: null }), ['/scans/p1.jpg', '/scans/p2.jpg'])).toThrow(/missing result/);
    expect(() => parseVisionBatchOutput(JSON.stringify({ path: '/scans/other.jpg', text: 'ok', error: null }), ['/scans/p1.jpg'])).toThrow(/unexpected path/);
  });

  test('runVisionBatchAsync processes multiple paths in one process across chunk boundaries and preserves order', async () => {
    const dir = makeTempDir('book-ocr-batch-');
    const fakeHelper = join(dir, 'fake-vision.js');
    writeFileSync(
      fakeHelper,
      `
      const fs = require('node:fs');
      const lines = fs.readFileSync(0, 'utf8').split(/\\r?\\n/).filter(Boolean);
      const pid = process.pid;
      const out = lines.reverse().map((p, i) => JSON.stringify({ path: p, text: 'PID=' + pid + ' ข้อ ' + i + ' ' + p, error: null })).join('\\n') + '\\n';
      const mid = Math.floor(out.length / 2);
      process.stdout.write(out.slice(0, mid));
      setTimeout(() => process.stdout.write(out.slice(mid)), 10);
      `,
      'utf8',
    );
    const paths = ['/tmp/a.jpg', '/tmp/b.jpg', '/tmp/c.jpg'];
    const progress: number[] = [];
    const results = await runVisionBatchAsync('bun', [fakeHelper], paths, {
      onProgress: (done) => progress.push(done),
    });

    expect(results.map((r) => r.path)).toEqual(paths);
    const pids = new Set(results.map((r) => r.text.match(/PID=(\d+)/)?.[1]));
    expect(pids.size).toBe(1);
    expect(progress).toEqual([1, 2, 3]);
  });

  test('runVisionBatchAsync rejects newline paths, duplicate paths, and timeouts', async () => {
    await expect(runVisionBatchAsync('bun', ['-e', ''], ['/tmp/a\nb.jpg'])).rejects.toThrow(/newline/);
    await expect(runVisionBatchAsync('bun', ['-e', ''], ['/tmp/a.jpg', '/tmp/a.jpg'])).rejects.toThrow(/unique/);
    await expect(
      runVisionBatchAsync('bun', ['-e', 'setTimeout(() => {}, 5000)'], ['/tmp/a.jpg'], { timeoutMs: 100 }),
    ).rejects.toThrow(/timed out/i);
  });

  test('runVisionBatchWithFallback uses batch once when healthy, skips for 1 page, and falls back cleanly on crash or partial error', async () => {
    // Healthy multi-page batch
    let batchCalls = 0;
    let singleCalls = 0;
    const healthy = await runVisionBatchWithFallback(['p1', 'p2', 'p3'], {
      runBatch: async (paths) => {
        batchCalls += 1;
        return paths.map((p) => ({ path: p, text: `batch:${p}`, error: null }));
      },
      runSingle: async (p) => {
        singleCalls += 1;
        return `single:${p}`;
      },
    });
    expect(batchCalls).toBe(1);
    expect(singleCalls).toBe(0);
    expect(healthy).toEqual(['batch:p1', 'batch:p2', 'batch:p3']);

    // Single page skips batch
    batchCalls = 0;
    singleCalls = 0;
    const onePage = await runVisionBatchWithFallback(['only'], {
      runBatch: async () => {
        batchCalls += 1;
        return [];
      },
      runSingle: async (p) => {
        singleCalls += 1;
        return `single:${p}`;
      },
    });
    expect(batchCalls).toBe(0);
    expect(singleCalls).toBe(1);
    expect(onePage).toEqual(['single:only']);

    // Batch crash falls back to all single calls
    const fallbacks: string[] = [];
    const crashed = await runVisionBatchWithFallback(['p1', 'p2'], {
      concurrency: 2,
      onFallback: (r) => fallbacks.push(r),
      runBatch: async () => {
        throw new Error('batch crashed');
      },
      runSingle: async (p) => `single:${p}`,
    });
    expect(crashed).toEqual(['single:p1', 'single:p2']);
    expect(fallbacks[0]).toContain('batch crashed');

    // Partial page error retries only the failed page
    const retried: string[] = [];
    const partial = await runVisionBatchWithFallback(['p1', 'p2', 'p3'], {
      onFallback: (r) => fallbacks.push(r),
      runBatch: async () => [
        { path: 'p1', text: 'batch:p1', error: null },
        { path: 'p2', text: '', error: 'decode failed' },
        { path: 'p3', text: 'batch:p3', error: null },
      ],
      runSingle: async (p) => {
        retried.push(p);
        return `retry:${p}`;
      },
    });
    expect(retried).toEqual(['p2']);
    expect(partial).toEqual(['batch:p1', 'retry:p2', 'batch:p3']);
  });
});
