/**
 * Private local OCR & chapter-index pipeline for photographed reference books.
 *
 * Hard rules:
 *   - Commercial copyrighted books -> types & solving methods ONLY.
 *   - NEVER commit scans, JPGs, or OCR text.
 *   - Free local tools ONLY: macOS `sips` (HEIC -> JPG) + Apple Vision (`swift`/`swiftc`
 *     running `scripts/book-ocr-vision.swift` with `th-TH`/`en-US`, accurate level),
 *     with automatic fallback to `tesseract -l tha+eng` when Vision is unavailable.
 *   - Mandatory git-exclude safety guard: refuses (exit code 2) if input/output inside a
 *     git repo is not ignored/excluded, or if output targets tracked repo directories like
 *     `docs/` or `content/`. `--skip-safety-check` is ONLY honored outside any git repo.
 *
 * Usage:
 *   bun run scripts/book-ocr.ts --in .book-scans/raw [--out .book-scans/ocr]
 *     [--book <name> | --book-name <name>]
 *     [--split-ranges "vol1:1-150,vol2:151-404"]
 *     [--engine auto|vision|tesseract]
 *     [--dry-run] [--skip-safety-check]
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const VISION_SWIFT_SCRIPT = join(SCRIPT_DIR, 'book-ocr-vision.swift');
const DEFAULT_OUT_DIR = '.book-scans/ocr';

const SUPPORTED_IMAGE_EXTENSIONS = new Set([
  '.heic',
  '.heif',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.tif',
  '.tiff',
  '.bmp',
]);

const HEIC_EXTENSIONS = new Set(['.heic', '.heif']);

const FORBIDDEN_REPO_TOP_DIRS = new Set([
  'docs',
  'content',
  'apps',
  'packages',
  'scripts',
  'experiments',
  'e2e',
  'tools',
  'measurements',
  '.github',
  '.git',
]);

export type OcrEngineMode = 'auto' | 'vision' | 'tesseract';
export type ResolvedOcrEngine = 'vision' | 'tesseract';

export interface SafetyCheckOptions {
  skipSafetyCheck?: boolean;
  role?: 'input' | 'output';
}

export interface SafetyCheckResult {
  ok: true;
  insideGitRepo: boolean;
  repoRoot: string | null;
  resolvedPath: string;
}

export class SafetyGuardError extends Error {
  readonly exitCode = 2;

  constructor(message: string) {
    super(message);
    this.name = 'SafetyGuardError';
  }
}

export interface SplitRange {
  book: string;
  start: number;
  end: number;
}

export interface GroupPhotoOptions {
  bookName?: string;
  splitRanges?: SplitRange[];
}

export interface BookPhotoGroup {
  book: string;
  /** Relative POSIX paths sorted in natural order. */
  files: string[];
}

export interface PageRecord {
  page: number;
  filename: string;
  text: string;
}

export type HeadingKind =
  | 'chapter'
  | 'part'
  | 'section'
  | 'unit'
  | 'appendix'
  | 'toc'
  | 'numbered';

export interface ChapterHeading {
  page: number;
  filename: string;
  line: number;
  kind: HeadingKind;
  confidence: 'high' | 'medium';
  heading: string;
}

export interface ChapterIndex {
  book: string;
  generatedAt: string;
  pageCount: number;
  note: string;
  headings: ChapterHeading[];
}

interface CliOptions {
  inDir: string;
  outDir: string;
  bookName?: string;
  splitRanges?: SplitRange[];
  engine: OcrEngineMode;
  dryRun: boolean;
  skipSafetyCheck: boolean;
  help: boolean;
}

const NATURAL_CHUNK_RE = /(\d+)/;

/**
 * Natural filename comparator so `IMG_1`, `IMG_2`, `IMG_10` sort numerically.
 * Uses BigInt for numeric chunks to avoid floating-point precision loss on timestamps.
 */
export function naturalCompare(a: string, b: string): number {
  const aLower = a.toLowerCase();
  const bLower = b.toLowerCase();
  const aParts = aLower.split(NATURAL_CHUNK_RE);
  const bParts = bLower.split(NATURAL_CHUNK_RE);
  const maxLen = Math.max(aParts.length, bParts.length);

  for (let i = 0; i < maxLen; i += 1) {
    const aPart = aParts[i] ?? '';
    const bPart = bParts[i] ?? '';
    if (aPart === bPart) continue;

    const aIsNum = /^\d+$/.test(aPart);
    const bIsNum = /^\d+$/.test(bPart);

    if (aIsNum && bIsNum) {
      const aNum = BigInt(aPart);
      const bNum = BigInt(bPart);
      if (aNum !== bNum) return aNum < bNum ? -1 : 1;
      // Same numeric value (e.g. "02" vs "2"): shorter token first, then lexicographical.
      if (aPart.length !== bPart.length) return aPart.length - bPart.length;
    }

    if (aPart < bPart) return -1;
    if (aPart > bPart) return 1;
  }

  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function findNearestExistingDir(targetPath: string): string {
  let current = resolve(targetPath);
  while (true) {
    if (existsSync(current)) {
      try {
        if (statSync(current).isDirectory()) return current;
      } catch {
        // Keep walking upward if stat fails.
      }
      return dirname(current);
    }
    const parent = dirname(current);
    if (parent === current) return current;
    current = parent;
  }
}

function canonicalizePath(targetPath: string): string {
  let current = resolve(targetPath);
  const trailing: string[] = [];

  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    trailing.unshift(basename(current));
    current = parent;
  }

  let canonicalBase = current;
  if (existsSync(current)) {
    try {
      canonicalBase = realpathSync(current);
    } catch {
      canonicalBase = current;
    }
  }
  return trailing.length > 0 ? join(canonicalBase, ...trailing) : canonicalBase;
}

function findGitRepoRoot(targetPath: string): string | null {
  const probeDir = findNearestExistingDir(targetPath);
  const result = spawnSync('git', ['-C', probeDir, 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
  });
  if (result.status !== 0) return null;
  const root = result.stdout.trim();
  return root ? canonicalizePath(root) : null;
}

function isIgnoredByGit(repoRoot: string, targetPath: string): boolean {
  const rel = relative(repoRoot, targetPath);
  if (!rel || rel.startsWith('..')) return false;

  const posixRel = rel.split(sep).join('/');
  // Check both exact path and a trailing-slash directory path so directory-only rules
  // like `.book-scans/` match even before the folder exists on disk.
  const candidates = [posixRel, `${posixRel.replace(/\/+$/, '')}/`];
  for (const candidate of candidates) {
    const res = spawnSync('git', ['-C', repoRoot, 'check-ignore', '-q', '--', candidate], {
      encoding: 'utf8',
    });
    if (res.status === 0) return true;
  }
  return false;
}

function buildSafetyInstructions(role: 'input' | 'output', displayPath: string, reason: string): string {
  return [
    `[SAFETY STOP] Refusing to use ${role} directory: ${displayPath}`,
    `Reason: ${reason}`,
    '',
    'EN: Commercial book scans and OCR text must NEVER be tracked or committed to git.',
    '    Add your private folder to .git/info/exclude before running this tool:',
    "      echo '.book-scans/' >> .git/info/exclude",
    '      git check-ignore -v .book-scans/',
    '    Never write OCR outputs into docs/, content/, apps/, packages/, or scripts/.',
    '',
    'TH: ไม่อนุญาตให้ใช้โฟลเดอร์ที่ไม่ได้ถูก ignore โดย git เพื่อป้องกันไฟล์สแกนหนังสือหรือข้อความ OCR หลุดเข้า repo',
    '    กรุณาเพิ่มโฟลเดอร์ส่วนตัวใน .git/info/exclude ก่อนรันคำสั่ง:',
    "      echo '.book-scans/' >> .git/info/exclude",
    '      git check-ignore -v .book-scans/',
    '    ห้ามเขียนไฟล์ OCR ลงใน docs/, content/, apps/, packages/ หรือ scripts/',
  ].join('\n');
}

/**
 * Mandatory git-exclude safety guard.
 * Refuses (throws SafetyGuardError with exitCode 2) when:
 *   - Inside a git repo and the path is repo root or under a tracked area (docs/, content/, ...).
 *   - Inside a git repo and `git check-ignore -q` does not match the path (even with --skip-safety-check).
 */
export function assertIgnoredOutputDir(
  targetDir: string,
  options: SafetyCheckOptions = {},
): SafetyCheckResult {
  const role = options.role ?? 'output';
  const resolvedPath = canonicalizePath(targetDir);
  const repoRoot = findGitRepoRoot(resolvedPath);

  if (!repoRoot) {
    // Outside any git repository (e.g. /tmp/...).
    return {
      ok: true,
      insideGitRepo: false,
      repoRoot: null,
      resolvedPath,
    };
  }

  const rel = relative(repoRoot, resolvedPath);
  const posixRel = rel.split(sep).join('/');
  const firstSegment = posixRel.split('/')[0] ?? '';

  if (rel === '' || rel === '.') {
    throw new SafetyGuardError(
      buildSafetyInstructions(role, resolvedPath, 'Target path is the git repository root.'),
    );
  }

  if (FORBIDDEN_REPO_TOP_DIRS.has(firstSegment)) {
    throw new SafetyGuardError(
      buildSafetyInstructions(
        role,
        resolvedPath,
        `Path is inside forbidden repository directory '${firstSegment}/'.`,
      ),
    );
  }

  if (options.skipSafetyCheck) {
    throw new SafetyGuardError(
      buildSafetyInstructions(
        role,
        resolvedPath,
        '--skip-safety-check is NOT allowed inside a git repository (allowed only for paths outside git, e.g. /tmp).',
      ),
    );
  }

  if (!isIgnoredByGit(repoRoot, resolvedPath)) {
    throw new SafetyGuardError(
      buildSafetyInstructions(
        role,
        resolvedPath,
        `Path '${posixRel}' is NOT ignored by git (.gitignore or .git/info/exclude).`,
      ),
    );
  }

  return {
    ok: true,
    insideGitRepo: true,
    repoRoot,
    resolvedPath,
  };
}

export function sanitizeBookSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^\.+/, '')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!cleaned) {
    throw new Error(`Invalid book name: "${raw}"`);
  }
  return cleaned;
}

export function parseSplitRanges(spec: string): SplitRange[] {
  const trimmed = spec.trim();
  if (!trimmed) {
    throw new Error('--split-ranges cannot be empty');
  }

  const ranges: SplitRange[] = [];
  for (const part of trimmed.split(',')) {
    const item = part.trim();
    const match = item.match(/^([^:]+):(\d+)-(\d+)$/);
    if (!match) {
      throw new Error(
        `Invalid --split-ranges entry "${item}". Expected format: "bookA:1-150,bookB:151-404".`,
      );
    }
    const book = sanitizeBookSlug(match[1]);
    const start = Number.parseInt(match[2], 10);
    const end = Number.parseInt(match[3], 10);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
      throw new Error(`Invalid page range "${item}": start must be >= 1 and end >= start.`);
    }
    ranges.push({ book, start, end });
  }

  const sortedByStart = [...ranges].sort((a, b) => a.start - b.start);
  const seenBooks = new Set<string>();
  for (let i = 0; i < sortedByStart.length; i += 1) {
    const curr = sortedByStart[i];
    if (seenBooks.has(curr.book)) {
      throw new Error(`Duplicate book name "${curr.book}" in --split-ranges.`);
    }
    seenBooks.add(curr.book);
    if (i > 0) {
      const prev = sortedByStart[i - 1];
      if (curr.start <= prev.end) {
        throw new Error(
          `Overlapping ranges in --split-ranges: ${prev.book} (${prev.start}-${prev.end}) overlaps ${curr.book} (${curr.start}-${curr.end}).`,
        );
      }
    }
  }

  return ranges;
}

export function isSupportedPhotoFile(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/');
  const segments = normalized.split('/');
  if (segments.some((seg) => seg.startsWith('.') || seg === '__MACOSX')) {
    return false;
  }
  const ext = posix.extname(normalized).toLowerCase();
  return SUPPORTED_IMAGE_EXTENSIONS.has(ext);
}

/**
 * Groups photo files into books supporting both:
 *   1. Subfolder-per-book layouts (`book-a/IMG_1.HEIC`, `book-b/IMG_1.HEIC`)
 *   2. Flat folders (e.g. ~404 photos) with optional `--book-name` or `--split-ranges`
 */
export function groupPhotoFiles(
  relativeFiles: string[],
  options: GroupPhotoOptions = {},
): BookPhotoGroup[] {
  const photos = relativeFiles
    .map((file) => file.replace(/\\/g, '/').replace(/^\.\//, ''))
    .filter(isSupportedPhotoFile);

  if (photos.length === 0) return [];

  const rootPhotos: string[] = [];
  const subfolderBuckets = new Map<string, string[]>();

  for (const file of photos) {
    const slashIndex = file.indexOf('/');
    if (slashIndex === -1) {
      rootPhotos.push(file);
    } else {
      const rawBook = file.slice(0, slashIndex);
      const bookKey = sanitizeBookSlug(rawBook);
      const bucket = subfolderBuckets.get(bookKey) ?? [];
      bucket.push(file);
      subfolderBuckets.set(bookKey, bucket);
    }
  }

  const groups: BookPhotoGroup[] = [];

  if (subfolderBuckets.size === 0) {
    // Pure flat folder layout.
    rootPhotos.sort(naturalCompare);
    if (options.splitRanges && options.splitRanges.length > 0) {
      for (const range of options.splitRanges) {
        if (range.start > rootPhotos.length) {
          throw new Error(
            `Range ${range.book}:${range.start}-${range.end} starts past total photo count (${rootPhotos.length}).`,
          );
        }
        if (range.end > rootPhotos.length) {
          throw new Error(
            `Range ${range.book}:${range.start}-${range.end} exceeds total photo count (${rootPhotos.length}).`,
          );
        }
        groups.push({
          book: sanitizeBookSlug(range.book),
          files: rootPhotos.slice(range.start - 1, range.end),
        });
      }
      return groups;
    }

    groups.push({
      book: sanitizeBookSlug(options.bookName ?? 'book'),
      files: rootPhotos,
    });
    return groups;
  }

  if (options.splitRanges && options.splitRanges.length > 0) {
    throw new Error(
      '--split-ranges is only supported for flat folders (no subfolders containing photos).',
    );
  }

  const sortedBooks = [...subfolderBuckets.keys()].sort(naturalCompare);
  for (const book of sortedBooks) {
    const files = subfolderBuckets.get(book) ?? [];
    files.sort(naturalCompare);
    groups.push({ book, files });
  }

  if (rootPhotos.length > 0) {
    rootPhotos.sort(naturalCompare);
    const baseSlug = sanitizeBookSlug(options.bookName ?? 'root');
    const used = new Set(sortedBooks);
    let rootBook = baseSlug;
    if (used.has(rootBook)) {
      let suffix = 2;
      while (used.has(`${baseSlug}-${suffix}`)) suffix += 1;
      rootBook = `${baseSlug}-${suffix}`;
    }
    groups.push({
      book: rootBook,
      files: rootPhotos,
    });
  }

  return groups;
}

/**
 * Formats one page of OCR output with the exact required marker format:
 *   === PAGE <n> (<original-filename>) ===
 */
export function formatPageBlock(pageNumber: number, originalFilename: string, text: string): string {
  const cleanName = posix.basename(originalFilename.replace(/\\/g, '/'));
  const normalized = text.replace(/\r\n?/g, '\n').trimEnd();
  return `=== PAGE ${pageNumber} (${cleanName}) ===\n${normalized}\n`;
}

const NUM_TOKEN = '[\\d๐-๙]+';
// JS `\b` only treats ASCII `[A-Za-z0-9_]` as word chars, which breaks Thai words & Thai numerals.
const HEADING_END = '(?=$|[\\s:.\\-–—(\\[])';
const NUM_END = '(?![\\d๐-๙])';

const HEADING_PATTERNS: Array<{
  kind: HeadingKind;
  confidence: 'high' | 'medium';
  regex: RegExp;
}> = [
  {
    kind: 'toc',
    confidence: 'high',
    regex: new RegExp(`^(?:สารบัญ|table\\s+of\\s+contents)${HEADING_END}`, 'i'),
  },
  {
    kind: 'chapter',
    confidence: 'high',
    regex: new RegExp(`^(?:บทที่\\s*${NUM_TOKEN}|chapter\\s+${NUM_TOKEN})${NUM_END}`, 'i'),
  },
  {
    kind: 'part',
    confidence: 'high',
    regex: new RegExp(`^(?:(?:ตอนที่|ส่วนที่|ภาคที่|หมวดที่)\\s*${NUM_TOKEN}|part\\s+${NUM_TOKEN})${NUM_END}`, 'i'),
  },
  {
    kind: 'unit',
    confidence: 'high',
    regex: new RegExp(`^(?:(?:หน่วยที่|เรื่องที่)\\s*${NUM_TOKEN}|(?:unit|lesson|module)\\s+${NUM_TOKEN})${NUM_END}`, 'i'),
  },
  {
    kind: 'section',
    confidence: 'high',
    regex: new RegExp(`^(?:หัวข้อ(?:ที่)?\\s*${NUM_TOKEN}|section\\s+${NUM_TOKEN})${NUM_END}`, 'i'),
  },
  {
    kind: 'appendix',
    confidence: 'high',
    regex: new RegExp(`^(?:ภาคผนวก(?:\\s*[ก-ฮA-Z\\d๐-๙]+)?|appendix(?:\\s+[A-Z\\d]+)?)${HEADING_END}`, 'i'),
  },
  {
    kind: 'numbered',
    confidence: 'medium',
    // Multi-level or numbered section headings like "1.2 หลักการทั่วไป" or "2. บทนำ".
    // Avoids single-choice markers, question prompts ending in "?", or long prose lines.
    regex: new RegExp(`^${NUM_TOKEN}(?:\\.${NUM_TOKEN}){0,2}(?:\\.)?\\s+[\\p{L}].{2,80}$`, 'u'),
  },
];

function classifyHeadingLine(rawLine: string): {
  kind: HeadingKind;
  confidence: 'high' | 'medium';
  heading: string;
} | null {
  const line = rawLine.replace(/\s+/g, ' ').trim();
  if (line.length < 3 || line.length > 110) return null;

  // Exclude obvious question/choice artifacts.
  if (line.endsWith('?') || line.endsWith('？')) return null;
  if (/^[กขคงจ]\.\s*/.test(line)) return null;
  if (/^ข้อ(?:ที่)?\s*[\d๐-๙]+/.test(line)) return null;

  for (const pattern of HEADING_PATTERNS) {
    if (!pattern.regex.test(line)) continue;
    // Extra guard for medium-confidence numbered lines: skip trailing periods typical of full sentences.
    if (pattern.kind === 'numbered' && line.length > 85) continue;
    return {
      kind: pattern.kind,
      confidence: pattern.confidence,
      heading: line,
    };
  }
  return null;
}

/**
 * Extracts candidate chapter/section headings for manual spot-checking against photos.
 */
export function buildChapterIndex(
  book: string,
  pages: PageRecord[],
  generatedAt = new Date().toISOString(),
): ChapterIndex {
  const headings: ChapterHeading[] = [];

  for (const pageRecord of pages) {
    const lines = pageRecord.text.replace(/\r\n?/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const match = classifyHeadingLine(lines[i] ?? '');
      if (!match) continue;
      headings.push({
        page: pageRecord.page,
        filename: posix.basename(pageRecord.filename.replace(/\\/g, '/')),
        line: i + 1,
        kind: match.kind,
        confidence: match.confidence,
        heading: match.heading,
      });
    }
  }

  return {
    book,
    generatedAt,
    pageCount: pages.length,
    note: 'Candidate headings auto-detected from OCR for spot-checking against original photos. Do not commit this file.',
    headings,
  };
}

function collectPhotoFiles(rootDir: string): string[] {
  const results: string[] = [];

  function walk(currentDir: string): void {
    const entries = readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === '__MACOSX') continue;
      const fullPath = join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const rel = relative(rootDir, fullPath).split(sep).join('/');
        if (isSupportedPhotoFile(rel)) {
          results.push(rel);
        }
      }
    }
  }

  walk(rootDir);
  return results;
}

function hasCommand(cmd: string): boolean {
  const res = spawnSync('which', [cmd], { encoding: 'utf8' });
  return res.status === 0;
}

function resolveEngine(requested: OcrEngineMode): ResolvedOcrEngine {
  const canUseVision =
    process.platform === 'darwin' &&
    existsSync(VISION_SWIFT_SCRIPT) &&
    (hasCommand('swiftc') || hasCommand('swift'));
  const canUseTesseract = hasCommand('tesseract');

  if (requested === 'vision') {
    if (!canUseVision) {
      throw new Error(
        'Vision OCR requested, but requires macOS with swift/swiftc and scripts/book-ocr-vision.swift.',
      );
    }
    return 'vision';
  }

  if (requested === 'tesseract') {
    if (!canUseTesseract) {
      throw new Error(
        'Tesseract OCR requested, but `tesseract` was not found on PATH. Install tesseract with Thai+English language data (tha+eng).',
      );
    }
    return 'tesseract';
  }

  if (canUseVision) return 'vision';
  if (canUseTesseract) return 'tesseract';
  throw new Error(
    'No local OCR engine available. Use macOS Vision (swift/swiftc) or install `tesseract` with `tha+eng` language data.',
  );
}

function resolveVisionCacheDir(): string {
  const home = homedir();
  const base = home ? join(home, '.cache', 'beeready-book-ocr') : join(tmpdir(), `beeready-book-ocr-${process.getuid?.() ?? process.pid}`);
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const st = lstatSync(base);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`Refusing unsafe Vision helper cache path: ${base}`);
  }
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
    throw new Error(`Refusing Vision helper cache dir not owned by current user: ${base}`);
  }
  chmodSync(base, 0o700);
  return base;
}

function ensureVisionBinary(): string | null {
  if (!hasCommand('swiftc')) return null;
  const binDir = resolveVisionCacheDir();
  const binPath = join(binDir, 'book-ocr-vision');

  const needsCompile =
    !existsSync(binPath) || statSync(VISION_SWIFT_SCRIPT).mtimeMs > statSync(binPath).mtimeMs;

  if (needsCompile) {
    console.log('Compiling scripts/book-ocr-vision.swift for faster batch OCR...');
    const tmpBin = join(binDir, `book-ocr-vision.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
    try {
      const compile = spawnSync('swiftc', ['-O', VISION_SWIFT_SCRIPT, '-o', tmpBin], {
        encoding: 'utf8',
        timeout: DEFAULT_COMMAND_TIMEOUT_MS,
      });
      if (compile.error || compile.status !== 0) {
        console.warn(
          `Warning: swiftc compilation failed, falling back to interpreted swift:\n${compile.error?.message ?? compile.stderr.trim()}`,
        );
        return null;
      }
      chmodSync(tmpBin, 0o700);
      renameSync(tmpBin, binPath);
    } finally {
      if (existsSync(tmpBin)) rmSync(tmpBin, { force: true });
    }
  }
  return binPath;
}

export const DEFAULT_OCR_CONCURRENCY = Math.max(1, Math.min(4, cpus().length || 2));

const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;
const MAX_STDERR_BYTES = 1024 * 1024;
const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;

export function writeFileAtomic(targetPath: string, content: string): void {
  const dir = dirname(targetPath);
  const tmpPath = join(dir, `.${basename(targetPath)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    writeFileSync(tmpPath, content, 'utf8');
    renameSync(tmpPath, targetPath);
  } catch (err) {
    if (existsSync(tmpPath)) rmSync(tmpPath, { force: true });
    throw err;
  }
}

export function runCommandAsync(
  cmd: string,
  args: string[],
  label: string,
  timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(err);
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_OUTPUT_BYTES) {
        child.kill();
        fail(new Error(`${label} exceeded maxBuffer (${MAX_OUTPUT_BYTES} bytes)`));
        return;
      }
      stdoutChunks.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes < MAX_STDERR_BYTES) {
        const keep = chunk.subarray(0, MAX_STDERR_BYTES - stderrBytes);
        stderrChunks.push(keep);
        stderrBytes += keep.length;
      }
    });
    child.on('error', (err) => fail(new Error(`${label} failed to spawn: ${err.message}`)));
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (code !== 0) {
        rejectPromise(new Error(`${label} failed: ${stderr.trim() || stdout.trim()}`));
        return;
      }
      resolvePromise(stdout);
    });
  });
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  if (items.length === 0) return results;
  const concurrency = Math.max(1, Math.min(limit, items.length));
  let nextIndex = 0;
  let firstError: unknown;
  let hasError = false;
  const runners = Array.from({ length: concurrency }, async () => {
    while (!hasError) {
      const idx = nextIndex++;
      if (idx >= items.length) return;
      try {
        results[idx] = await worker(items[idx]!, idx);
      } catch (err) {
        if (!hasError) {
          hasError = true;
          firstError = err;
        }
      }
    }
  });
  await Promise.all(runners);
  if (hasError) throw firstError;
  return results;
}

async function convertHeicIfNeeded(
  srcPath: string,
  book: string,
  pageNumber: number,
  outDir: string,
): Promise<string> {
  const ext = extname(srcPath).toLowerCase();
  if (!HEIC_EXTENSIONS.has(ext)) return srcPath;

  const convertedDir = join(outDir, 'converted', book);
  mkdirSync(convertedDir, { recursive: true });
  const baseName = basename(srcPath, extname(srcPath));
  const padded = String(pageNumber).padStart(4, '0');
  const dstPath = join(convertedDir, `${padded}-${baseName}.jpg`);

  const needsConvert =
    !existsSync(dstPath) || statSync(srcPath).mtimeMs > statSync(dstPath).mtimeMs;
  if (needsConvert) {
    await runCommandAsync(
      'sips',
      ['-s', 'format', 'jpeg', srcPath, '--out', dstPath],
      `sips conversion for ${srcPath}`,
    );
  }
  return dstPath;
}

async function runOcr(imagePath: string, engine: ResolvedOcrEngine, visionBinary: string | null): Promise<string> {
  if (engine === 'vision') {
    const cmd = visionBinary ?? 'swift';
    const args = visionBinary ? [imagePath] : [VISION_SWIFT_SCRIPT, imagePath];
    return runCommandAsync(cmd, args, `Vision OCR for ${imagePath}`);
  }

  return runCommandAsync(
    'tesseract',
    [imagePath, 'stdout', '-l', 'tha+eng'],
    `Tesseract OCR for ${imagePath}`,
  );
}

export interface VisionBatchResult {
  path: string;
  text: string;
  error: string | null;
}

export interface VisionBatchOptions {
  timeoutMs?: number;
  maxOutputBytes?: number;
  onProgress?: (completed: number, total: number) => void;
}

function parseVisionBatchLine(line: string, lineNumber: number): VisionBatchResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch (err) {
    throw new Error(`Invalid Vision batch JSON on line ${lineNumber}: ${(err as Error).message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Vision batch JSON on line ${lineNumber} must be an object`);
  }
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.path !== 'string' || obj.path.length === 0) {
    throw new Error(`Vision batch JSON on line ${lineNumber} missing string "path"`);
  }
  if (typeof obj.text !== 'string') {
    throw new Error(`Vision batch JSON on line ${lineNumber} missing string "text"`);
  }
  if (obj.error !== null && obj.error !== undefined && typeof obj.error !== 'string') {
    throw new Error(`Vision batch JSON on line ${lineNumber} has invalid "error" field`);
  }
  return {
    path: obj.path,
    text: obj.text,
    error: obj.error ?? null,
  };
}

export function parseVisionBatchOutput(
  rawStdout: string,
  expectedPaths: readonly string[],
): Map<string, VisionBatchResult> {
  const byPath = new Map<string, VisionBatchResult>();
  const expectedSet = new Set(expectedPaths);
  const lines = rawStdout.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const entry = parseVisionBatchLine(line, i + 1);
    if (!expectedSet.has(entry.path)) {
      throw new Error(`Vision batch returned unexpected path: ${entry.path}`);
    }
    if (byPath.has(entry.path)) {
      throw new Error(`Vision batch returned duplicate result for path: ${entry.path}`);
    }
    byPath.set(entry.path, entry);
  }

  for (const path of expectedPaths) {
    if (!byPath.has(path)) {
      throw new Error(`Vision batch missing result for path: ${path}`);
    }
  }
  return byPath;
}

export function runVisionBatchAsync(
  cmd: string,
  args: string[],
  imagePaths: readonly string[],
  options: VisionBatchOptions = {},
): Promise<VisionBatchResult[]> {
  if (imagePaths.length === 0) return Promise.resolve([]);
  for (const path of imagePaths) {
    if (path.includes('\n') || path.includes('\r')) {
      return Promise.reject(new Error(`Image path cannot contain newline characters: ${JSON.stringify(path)}`));
    }
  }
  const uniqueCount = new Set(imagePaths).size;
  if (uniqueCount !== imagePaths.length) {
    return Promise.reject(new Error('Vision batch input paths must be unique'));
  }

  const timeoutMs = options.timeoutMs ?? Math.max(DEFAULT_COMMAND_TIMEOUT_MS, imagePaths.length * 30_000);
  const maxOutputBytes =
    options.maxOutputBytes ?? Math.min(256 * 1024 * 1024, Math.max(MAX_OUTPUT_BYTES, imagePaths.length * 512 * 1024));

  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const expectedSet = new Set(imagePaths);
    const byPath = new Map<string, VisionBatchResult>();
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let pendingLine = '';
    let lineCount = 0;
    let settled = false;

    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`Vision batch OCR timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(err);
    };

    const consumeLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;
      lineCount += 1;
      const entry = parseVisionBatchLine(line, lineCount);
      if (!expectedSet.has(entry.path)) {
        throw new Error(`Vision batch returned unexpected path: ${entry.path}`);
      }
      if (byPath.has(entry.path)) {
        throw new Error(`Vision batch returned duplicate result for path: ${entry.path}`);
      }
      byPath.set(entry.path, entry);
      options.onProgress?.(byPath.size, imagePaths.length);
    };

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (settled) return;
      stdoutBytes += Buffer.byteLength(chunk, 'utf8');
      if (stdoutBytes > maxOutputBytes) {
        child.kill();
        fail(new Error(`Vision batch OCR exceeded maxBuffer (${maxOutputBytes} bytes)`));
        return;
      }
      pendingLine += chunk;
      const parts = pendingLine.split(/\r?\n/);
      pendingLine = parts.pop() ?? '';
      try {
        for (const part of parts) consumeLine(part);
      } catch (err) {
        child.kill();
        fail(err instanceof Error ? err : new Error(String(err)));
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes < MAX_STDERR_BYTES) {
        const keep = chunk.subarray(0, MAX_STDERR_BYTES - stderrBytes);
        stderrChunks.push(keep);
        stderrBytes += keep.length;
      }
    });

    // Swallow EPIPE on early exit; the close handler surfaces the exit status and stderr.
    child.stdin?.on('error', () => {});
    child.on('error', (err) => fail(new Error(`Vision batch OCR failed to spawn: ${err.message}`)));
    child.on('close', (code) => {
      if (settled) return;
      try {
        if (pendingLine.trim()) consumeLine(pendingLine);
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
      if (code !== 0) {
        fail(new Error(`Vision batch OCR exited ${code}${stderr ? `: ${stderr}` : ''}`));
        return;
      }
      for (const path of imagePaths) {
        if (!byPath.has(path)) {
          fail(new Error(`Vision batch missing result for path: ${path}${stderr ? ` (${stderr})` : ''}`));
          return;
        }
      }
      settled = true;
      clearTimeout(timer);
      resolvePromise(imagePaths.map((path) => byPath.get(path)!));
    });

    child.stdin?.end(`${imagePaths.join('\n')}\n`, 'utf8');
  });
}

export interface VisionBatchFallbackDeps {
  runBatch: (paths: readonly string[]) => Promise<VisionBatchResult[]>;
  runSingle: (path: string) => Promise<string>;
  concurrency?: number;
  onFallback?: (reason: string) => void;
  onProgress?: (completed: number, total: number) => void;
}

export async function runVisionBatchWithFallback(
  imagePaths: readonly string[],
  deps: VisionBatchFallbackDeps,
): Promise<string[]> {
  if (imagePaths.length === 0) return [];
  const concurrency = deps.concurrency ?? DEFAULT_OCR_CONCURRENCY;
  if (imagePaths.length === 1) {
    const text = await deps.runSingle(imagePaths[0]!);
    deps.onProgress?.(1, 1);
    return [text];
  }

  let batchResults: VisionBatchResult[];
  try {
    batchResults = await deps.runBatch(imagePaths);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    deps.onFallback?.(reason);
    let completed = 0;
    return mapWithConcurrency(imagePaths, concurrency, async (path) => {
      const text = await deps.runSingle(path);
      completed += 1;
      deps.onProgress?.(completed, imagePaths.length);
      return text;
    });
  }

  const byPath = new Map(batchResults.map((entry) => [entry.path, entry]));
  const missingOrErrored = imagePaths.filter((path) => {
    const entry = byPath.get(path);
    return !entry || (entry.error !== null && entry.error !== '');
  });

  if (missingOrErrored.length === 0) {
    return imagePaths.map((path) => byPath.get(path)!.text);
  }

  deps.onFallback?.(
    `${missingOrErrored.length} page(s) failed in Vision batch mode; retrying those pages individually`,
  );
  const retried = await mapWithConcurrency(missingOrErrored, concurrency, (path) => deps.runSingle(path));
  const retryByPath = new Map(missingOrErrored.map((path, idx) => [path, retried[idx]!]));
  return imagePaths.map((path) => (retryByPath.has(path) ? retryByPath.get(path)! : byPath.get(path)!.text));
}

function parseCliArgs(argv: string[]): CliOptions {
  let inDir = '';
  let outDir = DEFAULT_OUT_DIR;
  let bookName: string | undefined;
  let splitRanges: SplitRange[] | undefined;
  let engine: OcrEngineMode = 'auto';
  let dryRun = false;
  let skipSafetyCheck = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      help = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--skip-safety-check') {
      skipSafetyCheck = true;
    } else if (arg === '--in') {
      inDir = argv[++i] ?? '';
    } else if (arg === '--out') {
      outDir = argv[++i] ?? '';
    } else if (arg === '--book' || arg === '--book-name') {
      bookName = argv[++i] ?? '';
    } else if (arg === '--split-ranges') {
      splitRanges = parseSplitRanges(argv[++i] ?? '');
    } else if (arg === '--engine') {
      const value = argv[++i] ?? '';
      if (value !== 'auto' && value !== 'vision' && value !== 'tesseract') {
        throw new Error(`Invalid --engine "${value}". Expected auto, vision, or tesseract.`);
      }
      engine = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { inDir, outDir, bookName, splitRanges, engine, dryRun, skipSafetyCheck, help };
}

function printUsage(): void {
  console.log(
    [
      'Usage: bun run scripts/book-ocr.ts --in <dir> [options]',
      '',
      'Options:',
      '  --in <dir>              Input photo folder (subfolder-per-book or flat folder)',
      `  --out <dir>             Output folder (default: ${DEFAULT_OUT_DIR})`,
      '  --book, --book-name <n> Book name when --in is a flat folder without --split-ranges',
      '  --split-ranges <spec>   Split flat folder by 1-based sorted indices, e.g. "vol1:1-150,vol2:151-404"',
      '  --engine <mode>         OCR engine: auto | vision | tesseract (default: auto)',
      '  --dry-run               Show plan without running sips/OCR or writing files',
      '  --skip-safety-check     Skip check ONLY for paths outside any git repository (e.g. /tmp)',
      '  -h, --help              Show this help text',
    ].join('\n'),
  );
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    return;
  }

  if (!options.inDir) {
    printUsage();
    throw new Error('Missing required --in <dir> argument.');
  }

  // Mandatory safety guard BEFORE reading photos or writing any output.
  const inCheck = assertIgnoredOutputDir(options.inDir, {
    skipSafetyCheck: options.skipSafetyCheck,
    role: 'input',
  });
  const outCheck = assertIgnoredOutputDir(options.outDir, {
    skipSafetyCheck: options.skipSafetyCheck,
    role: 'output',
  });

  if (!existsSync(inCheck.resolvedPath) || !statSync(inCheck.resolvedPath).isDirectory()) {
    throw new Error(`Input directory does not exist: ${inCheck.resolvedPath}`);
  }

  const allPhotos = collectPhotoFiles(inCheck.resolvedPath);
  if (allPhotos.length === 0) {
    throw new Error(`No supported photo files found in ${inCheck.resolvedPath}`);
  }

  const inferredBookName = options.bookName || basename(inCheck.resolvedPath);
  const groups = groupPhotoFiles(allPhotos, {
    bookName: inferredBookName,
    splitRanges: options.splitRanges,
  });

  const engine = options.dryRun
    ? (() => {
        try {
          return resolveEngine(options.engine);
        } catch {
          return options.engine;
        }
      })()
    : resolveEngine(options.engine);

  const heicCount = allPhotos.filter((f) => HEIC_EXTENSIONS.has(posix.extname(f).toLowerCase())).length;

  console.log(`Input : ${inCheck.resolvedPath} (${allPhotos.length} photos, ${heicCount} HEIC/HEIF)`);
  console.log(`Output: ${outCheck.resolvedPath}`);
  console.log(`Engine: ${engine}${options.dryRun ? ' (dry-run)' : ''}`);
  for (const group of groups) {
    console.log(
      `  - book "${group.book}": ${group.files.length} pages -> ${group.book}.txt, ${group.book}-index.json`,
    );
  }

  if (options.dryRun) {
    console.log('Dry run complete. No files converted or written.');
    return;
  }

  if (heicCount > 0 && engine !== 'vision' && !hasCommand('sips')) {
    throw new Error('HEIC/HEIF photos detected, but macOS `sips` is not available.');
  }

  mkdirSync(outCheck.resolvedPath, { recursive: true });
  const visionBinary = engine === 'vision' ? ensureVisionBinary() : null;

  for (const group of groups) {
    const useVisionBatch = engine === 'vision' && group.files.length > 1;
    console.log(
      useVisionBatch
        ? `\nProcessing "${group.book}" (${group.files.length} pages, Vision batch mode)...`
        : `\nProcessing "${group.book}" (${group.files.length} pages, concurrency=${DEFAULT_OCR_CONCURRENCY})...`,
    );

    const logProgress = (completed: number, total: number) => {
      if (completed % 25 === 0 || completed === total) {
        console.log(`  [${group.book}] ${completed}/${total}`);
      }
    };

    let texts: string[];
    if (useVisionBatch) {
      const srcPaths = group.files.map((relFile) => join(inCheck.resolvedPath, relFile));
      const batchCmd = visionBinary ?? 'swift';
      const batchArgs = visionBinary ? ['--batch-stdin'] : [VISION_SWIFT_SCRIPT, '--batch-stdin'];
      texts = await runVisionBatchWithFallback(srcPaths, {
        concurrency: DEFAULT_OCR_CONCURRENCY,
        onProgress: logProgress,
        onFallback: (reason) => console.warn(`  [${group.book}] Vision batch fallback: ${reason}`),
        runBatch: (paths) => runVisionBatchAsync(batchCmd, batchArgs, paths, { onProgress: logProgress }),
        runSingle: (path) => runOcr(path, 'vision', visionBinary),
      });
    } else {
      let completed = 0;
      texts = await mapWithConcurrency(
        group.files,
        DEFAULT_OCR_CONCURRENCY,
        async (relFile, i) => {
          const pageNumber = i + 1;
          const srcPath = join(inCheck.resolvedPath, relFile);
          const ocrInputPath =
            engine === 'vision'
              ? srcPath
              : await convertHeicIfNeeded(srcPath, group.book, pageNumber, outCheck.resolvedPath);
          const text = await runOcr(ocrInputPath, engine as ResolvedOcrEngine, visionBinary);

          completed += 1;
          logProgress(completed, group.files.length);
          return text;
        },
      );
    }

    const pages: PageRecord[] = group.files.map((relFile, i) => ({
      page: i + 1,
      filename: posix.basename(relFile),
      text: texts[i] ?? '',
    }));
    const blocks = pages.map((page) => formatPageBlock(page.page, page.filename, page.text));

    const txtPath = join(outCheck.resolvedPath, `${group.book}.txt`);
    const indexPath = join(outCheck.resolvedPath, `${group.book}-index.json`);
    const index = buildChapterIndex(group.book, pages);

    writeFileAtomic(txtPath, `${blocks.join('\n')}\n`);
    writeFileAtomic(indexPath, `${JSON.stringify(index, null, 2)}\n`);

    console.log(
      `Wrote ${txtPath} and ${indexPath} (${index.headings.length} candidate headings).`,
    );
  }
}

if (import.meta.main) {
  main().catch((err: unknown) => {
    if (err instanceof SafetyGuardError) {
      console.error(err.message);
      process.exit(err.exitCode);
    }
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
