/**
 * Offline importer & verifier for the ครูผู้ช่วย Google Drive Golden Seed question bank.
 *
 * Reads:
 *   - golden_2400.jsonl              (2,400 questions across CAT01–CAT06, 24 subtypes, 13-field contract)
 *   - engine_600m.py                 (optional procedural generator for MAJOR_01–MAJOR_14)
 *   - flashcards.jsonl               (optional active-recall flashcards; auto-detected next to --source)
 *   - rag_curriculum_chunks.jsonl    (optional structured lessons markdown corpus across 44 books)
 *
 * Writes gitignored R2-ready shards into `.cache/kru-r2/` (never commits them, never touches remote):
 *   - <out>/manifest.json                -> R2 key `kru/live/manifest.json` (pointer with `releasePrefix`)
 *   - <out>/flashcards.json              -> R2 key `kru/releases/<version>/flashcards.json`
 *   - <out>/tracks/<trackId>.json        -> R2 key `kru/releases/<version>/tracks/<trackId>.json`
 *   - <out>/lessons/<lessonId>.json      -> R2 key `kru/releases/<version>/lessons/<lessonId>.json`
 *
 * Usage:
 *   bun run qbank:fixture
 *   bun run qbank:verify
 *   bun run qbank:seed:local
 *   bun run scripts/import-drive-qbank.ts --source <golden.jsonl> [--engine <engine_600m.py> [--engine-sha256 <hex>]] [--lessons <rag_curriculum_chunks.jsonl>] [--major-count 100] [--seed 42] [--out .cache/kru-r2] [--verify]
 *   bun run scripts/import-drive-qbank.ts --upload --bucket <name> [--dry-run] [--confirm-remote-upload]
 */
import { spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { KruFlashcard } from '../packages/shared/src/kru/api';
import {
  type DriveCurriculumChunk,
  type DriveLessonError,
  validateDriveCurriculumChunk,
} from '../packages/shared/src/kru/drive-lesson-mapper';
import {
  DRIVE_CATEGORY_SUBTYPE_MAP,
  type DriveImportBundle,
  type DriveMappingError,
  type MappedDriveQuestion,
  buildDriveImportBundle,
  mapDriveFlashcard,
  validateDriveQuestion,
  verifyDriveImportBundle,
} from '../packages/shared/src/kru/drive-mapper';
import { KRU_MAJORS } from '../packages/shared/src/kru/majors';
import {
  KRU_R2_MANIFEST_KEY,
  KRU_R2_PREFIX,
  type KruR2FlashcardsFile,
  type KruR2LessonFile,
  type KruR2Manifest,
  type KruR2TrackShard,
  kruTrackKey,
} from '../packages/shared/src/kru/r2-schema';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = join(ROOT, '.cache/kru-r2');
const DEFAULT_LOCAL_BUCKET = 'beeready-kru-content-dev';
const KRU_R2_PREFIX_RE = /^kru\/(?:live|releases\/[A-Za-z0-9][A-Za-z0-9._-]{0,63})$/;
const RELEASE_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

type ReleaseManifest = KruR2Manifest & { releasePrefix?: string };

interface CliArgs {
  source?: string;
  flashcards?: string;
  lessons?: string;
  exportAdminLessons?: string;
  engine?: string;
  engineSha256?: string;
  majorCount: number;
  seed: number;
  fixture: boolean;
  out: string;
  verify: boolean;
  seedLocal: boolean;
  upload: boolean;
  dryRun: boolean;
  bucket?: string;
  confirmRemoteUpload: boolean;
  version: string;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    majorCount: 100,
    seed: 42,
    fixture: false,
    out: DEFAULT_OUT,
    verify: false,
    seedLocal: false,
    upload: false,
    dryRun: false,
    confirmRemoteUpload: false,
    version: 'drive-v1',
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    const next = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) {
        throw new Error(`Missing value for flag ${token}`);
      }
      return v;
    };

    switch (token) {
      case '--source':
        args.source = resolve(next());
        break;
      case '--flashcards':
        args.flashcards = resolve(next());
        break;
      case '--lessons':
        args.lessons = resolve(next());
        break;
      case '--export-admin-lessons':
        args.exportAdminLessons = resolve(next());
        break;
      case '--engine':
        args.engine = resolve(next());
        break;
      case '--engine-sha256':
        args.engineSha256 = next();
        break;
      case '--major-count': {
        const n = Number(next());
        if (!Number.isInteger(n) || n < 0) throw new Error(`--major-count must be a non-negative integer (got ${n})`);
        args.majorCount = n;
        break;
      }
      case '--seed': {
        const n = Number(next());
        if (!Number.isInteger(n)) throw new Error(`--seed must be an integer (got ${n})`);
        args.seed = n;
        break;
      }
      case '--fixture':
        args.fixture = true;
        break;
      case '--out':
        args.out = resolve(next());
        break;
      case '--verify':
        args.verify = true;
        break;
      case '--seed-local':
        args.seedLocal = true;
        break;
      case '--upload':
        args.upload = true;
        break;
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--bucket':
        args.bucket = next();
        break;
      case '--confirm-remote-upload':
        args.confirmRemoteUpload = true;
        break;
      case '--version':
        args.version = next();
        break;
      case '-h':
      case '--help':
        args.help = true;
        break;
      default:
        throw new Error(`Unknown flag: ${token}`);
    }
  }
  return args;
}

function formatErrors(errors: DriveMappingError[], limit = 20): string {
  const shown = errors.slice(0, limit).map((e) => {
    const loc = [e.source, e.line !== undefined ? `line ${e.line}` : '', e.id ?? '', e.field ?? '']
      .filter(Boolean)
      .join(' ');
    return `  - [${loc}] ${e.message}`;
  });
  if (errors.length > limit) {
    shown.push(`  ... and ${errors.length - limit} more error(s)`);
  }
  return shown.join('\n');
}

function parseJsonlQuestions(
  content: string,
  source: 'golden' | 'engine',
  label: string,
): MappedDriveQuestion[] {
  const mapped: MappedDriveQuestion[] = [];
  const errors: DriveMappingError[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!.trim();
    if (!rawLine) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine);
    } catch (err) {
      errors.push({
        source,
        line: i + 1,
        message: `invalid JSON: ${(err as Error).message}`,
      });
      continue;
    }
    const res = validateDriveQuestion(parsed, { source, line: i + 1 });
    if (res.ok) mapped.push(res.value);
    else errors.push(...res.errors);
  }

  if (errors.length > 0) {
    throw new Error(`Failed validating ${label} (${errors.length} error(s)):\n${formatErrors(errors)}`);
  }
  return mapped;
}

function parseJsonlFlashcards(content: string, label: string): KruFlashcard[] {
  const cards: KruFlashcard[] = [];
  const errors: DriveMappingError[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!.trim();
    if (!rawLine) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine);
    } catch (err) {
      errors.push({
        source: 'flashcard',
        line: i + 1,
        message: `invalid JSON: ${(err as Error).message}`,
      });
      continue;
    }
    const res = mapDriveFlashcard(parsed, { line: i + 1 });
    if (res.ok) cards.push(res.value);
    else errors.push(...res.errors);
  }

  if (errors.length > 0) {
    throw new Error(`Failed validating ${label} (${errors.length} error(s)):\n${formatErrors(errors)}`);
  }
  return cards;
}

function formatLessonErrors(errors: DriveLessonError[], limit = 20): string {
  const shown = errors.slice(0, limit).map((e) => {
    const loc = [e.line !== undefined ? `line ${e.line}` : '', e.docId ?? '', e.chunkId ?? '', e.field ?? '']
      .filter(Boolean)
      .join(' ');
    return `  - [${loc}] ${e.message}`;
  });
  if (errors.length > limit) {
    shown.push(`  ... and ${errors.length - limit} more error(s)`);
  }
  return shown.join('\n');
}

function parseJsonlCurriculumChunks(content: string, label: string): DriveCurriculumChunk[] {
  const chunks: DriveCurriculumChunk[] = [];
  const errors: DriveLessonError[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!.trim();
    if (!rawLine) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine);
    } catch (err) {
      errors.push({
        line: i + 1,
        message: `invalid JSON: ${(err as Error).message}`,
      });
      continue;
    }
    const res = validateDriveCurriculumChunk(parsed, { line: i + 1 });
    if (res.ok) chunks.push(res.value);
    else errors.push(...res.errors);
  }

  if (errors.length > 0) {
    throw new Error(`Failed validating ${label} (${errors.length} error(s)):\n${formatLessonErrors(errors)}`);
  }
  return chunks;
}

const ENGINE_CONCURRENCY = 4;
const ENGINE_TIMEOUT_MS = 120_000;
const ENGINE_MAX_STDOUT_BYTES = 64 * 1024 * 1024;
const ENGINE_MAX_STDERR_BYTES = 1 * 1024 * 1024;

function scrubbedChildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['PATH', 'LANG', 'HOME'] as const) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

function runPythonEngineAsync(enginePath: string, majorCode: string, majorCount: number, seed: number): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(
      'python3',
      [enginePath, '--sample', '--track', majorCode, '--count', String(majorCount), '--seed', String(seed)],
      { stdio: ['ignore', 'pipe', 'pipe'], env: scrubbedChildEnv() },
    );
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`engine_600m.py timed out after ${ENGINE_TIMEOUT_MS}ms for ${majorCode}`));
    }, ENGINE_TIMEOUT_MS);

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(err);
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > ENGINE_MAX_STDOUT_BYTES) {
        child.kill();
        fail(new Error(`engine_600m.py exceeded max stdout (${ENGINE_MAX_STDOUT_BYTES} bytes) for ${majorCode}`));
        return;
      }
      stdoutChunks.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes < ENGINE_MAX_STDERR_BYTES) {
        const keep = chunk.subarray(0, ENGINE_MAX_STDERR_BYTES - stderrBytes);
        stderrChunks.push(keep);
        stderrBytes += keep.length;
      }
    });
    child.on('error', (err) => fail(new Error(`Failed to execute engine_600m.py for ${majorCode}: ${err.message}`)));
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (code !== 0) {
        rejectPromise(
          new Error(`engine_600m.py exited ${code} for ${majorCode}: ${(stderr || stdout).trim().slice(0, 400)}`),
        );
        return;
      }
      resolvePromise(stdout);
    });
  });
}

export function verifyFileSha256(filePath: string, expectedHex: string, label: string): void {
  const normalized = expectedHex.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(normalized)) {
    throw new Error(`Invalid --engine-sha256 digest for ${label}: expected 64 hex characters`);
  }
  const actual = createHash('sha256').update(readFileSync(filePath)).digest('hex');
  const actualBuf = Buffer.from(actual, 'hex');
  const expectedBuf = Buffer.from(normalized, 'hex');
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    throw new Error(
      `SHA-256 verification failed for ${label}: expected ${normalized}, got ${actual}`,
    );
  }
}

async function loadEngineQuestions(
  enginePath: string,
  majorCount: number,
  seed: number,
  expectedSha256?: string,
): Promise<MappedDriveQuestion[]> {
  if (!existsSync(enginePath)) {
    throw new Error(`engine script not found: ${enginePath}`);
  }
  if (expectedSha256 !== undefined) {
    verifyFileSha256(enginePath, expectedSha256, enginePath);
  }
  if (majorCount === 0) return [];

  const perMajor: MappedDriveQuestion[][] = new Array(KRU_MAJORS.length);
  await runWithConcurrency(KRU_MAJORS, ENGINE_CONCURRENCY, async (major, idx) => {
    const stdout = await runPythonEngineAsync(enginePath, major.code, majorCount, seed);
    const mapped = parseJsonlQuestions(stdout, 'engine', `engine_600m.py (${major.code})`);
    if (mapped.length !== majorCount) {
      throw new Error(`engine_600m.py (${major.code}) returned ${mapped.length} questions, expected ${majorCount}`);
    }
    perMajor[idx] = mapped;
  });
  return perMajor.flat();
}

function buildSyntheticFixture(version: string): DriveImportBundle {
  const mapped: MappedDriveQuestion[] = [];
  const answerKeys = ['ก', 'ข', 'ค', 'ง'] as const;

  let seq = 1;
  for (const key of Object.keys(DRIVE_CATEGORY_SUBTYPE_MAP)) {
    const [categoryId, subType] = key.split('::') as [string, string];
    // Generate enough questions per track so synthetic lessons can pick 5 unique quiz items.
    const perSubtype = categoryId === 'CAT06' ? 3 : 1;
    for (let k = 0; k < perSubtype; k++) {
      const ansKey = answerKeys[(seq - 1) % 4]!;
      const choices = { ก: 'ตัวเลือก ก', ข: 'ตัวเลือก ข', ค: 'ตัวเลือก ค', ง: 'ตัวเลือก ง' };
      const record = {
        id: `FIXTURE-${categoryId}-${subType}-${String(seq).padStart(3, '0')}`,
        exam_part: categoryId === 'CAT06' ? 'ภาค ค' : categoryId === 'CAT04' || categoryId === 'CAT05' ? 'ภาค ข' : 'ภาค ก',
        category_id: categoryId,
        category_name: `หมวดทดสอบ ${categoryId}`,
        sub_type: subType,
        difficulty: ((seq - 1) % 5) + 1,
        question: `[Fixture] คำถามทดสอบ ${categoryId} / ${subType} #${k + 1}`,
        choices,
        answer: ansKey,
        answer_text: choices[ansKey],
        explanation: `คำอธิบายทดสอบสำหรับ ${subType}`,
        ref_rule: `เกณฑ์อ้างอิง ${categoryId}`,
        trap_note: `ข้อควรระวังสำหรับ ${subType}`,
      };
      const res = validateDriveQuestion(record, { source: 'golden', line: seq });
      if (!res.ok) throw new Error(`Fixture record invalid:\n${formatErrors(res.errors)}`);
      mapped.push(res.value);
      seq++;
    }
  }

  for (const major of KRU_MAJORS) {
    const count = major.code === 'MAJOR_06' ? 5 : 1;
    for (let k = 0; k < count; k++) {
      const ansKey = answerKeys[(seq - 1) % 4]!;
      const choices = { ก: 'ตัวเลือก ก', ข: 'ตัวเลือก ข', ค: 'ตัวเลือก ค', ง: 'ตัวเลือก ง' };
      const record = {
        id: `FIXTURE-${major.code}-${String(k + 1).padStart(3, '0')}`,
        exam_part: 'ภาค ข',
        category_id: major.code,
        category_name: `วิชาเอก${major.shortTitle}`,
        sub_type: `${major.id.replace('-', '')}_fixture`,
        difficulty: 3,
        question: `[Fixture] คำถามวิชาเอก${major.title} #${k + 1}`,
        choices,
        answer: ansKey,
        answer_text: choices[ansKey],
        explanation: `คำอธิบายทดสอบสำหรับวิชาเอก${major.shortTitle}`,
        ref_rule: `หลักสูตรวิชาเอก ${major.code}`,
        trap_note: `ข้อควรระวังวิชาเอก ${major.code}`,
      };
      const res = validateDriveQuestion(record, { source: 'engine', line: seq });
      if (!res.ok) throw new Error(`Fixture major record invalid:\n${formatErrors(res.errors)}`);
      mapped.push(res.value);
      seq++;
    }
  }

  const flashcards: KruFlashcard[] = [
    {
      id: 'fixture-fc-cat01',
      subjectId: 'a-analysis',
      front: 'อนุกรมผลต่างชั้นที่ 2 คิดอย่างไร?',
      back: 'หาผลต่างระหว่างพจน์ติดกันสองรอบจนกว่าจะคงที่',
      tags: ['concept_flashcard', 'fixture', 'CAT01'],
    },
    {
      id: 'fixture-fc-cat03',
      subjectId: 'a-teacher',
      front: 'หลักธรรมาภิบาลมีกี่หลัก?',
      back: '6 หลักตาม พ.ร.ฎ.ว่าด้วยหลักเกณฑ์และวิธีการบริหารกิจการบ้านเมืองที่ดี พ.ศ. 2546',
      tags: ['concept_flashcard', 'fixture', 'CAT03'],
    },
    ...KRU_MAJORS.map((m) => ({
      id: `fixture-fc-${m.id}`,
      subjectId: 'b-major',
      topicId: `b-${m.id}`,
      majorId: m.id,
      front: `[Fixture] จุดเน้นวิชาเอก${m.shortTitle}`,
      back: `เนื้อหาสรุปสำหรับ ${m.title}`,
      tags: ['concept_flashcard', 'fixture', 'CAT05'],
    })),
  ];

  const fixtureChunks: DriveCurriculumChunk[] = [
    {
      chunk_id: 'fix-a-1',
      doc_id: 'prestudy_core_01_part_a_analytical_thai',
      doc_title: 'PreStudy 01 — ภาค ก คิดวิเคราะห์และภาษาไทย',
      doc_tier: 'core_prestudy',
      exam_part: 'ภาค ก',
      category_id: 'CAT01',
      major_code: null,
      major_slug: null,
      major_name_th: null,
      section_index: 1,
      section_title: 'อนุกรมตัวเลขและสูตรร้อยละ',
      content_markdown: [
        '# PreStudy 01',
        '> สรุปแก่นสำคัญสำหรับการคิดวิเคราะห์ให้เข้าใจใน 10 นาที',
        '',
        'ราคาป้าย / ราคาทุน = (100 + %กำไร) / (100 - %ส่วนลด)',
        '',
        '- **ท่าที่ 1**: สลับฟันปลา 2 แถว',
        '- **ท่าที่ 2**: ผลต่างชั้นที่ 1–2',
        '',
        'กับดัก: ห้ามนำเปอร์เซ็นต์ส่วนลดและกำไรมาบวกกันตรงๆ',
      ].join('\n'),
    },
    {
      chunk_id: 'fix-m06-1',
      doc_id: 'prestudy_major_06_computer',
      doc_title: 'PreStudy Major 06 — วิชาเอกคอมพิวเตอร์',
      doc_tier: 'major_prestudy',
      exam_part: 'ภาค ข',
      category_id: 'CAT05',
      major_code: 'MAJOR_06',
      major_slug: 'computer_digital_edtech',
      major_name_th: 'คอมพิวเตอร์',
      section_index: 1,
      section_title: 'โครงสร้างข้อมูลและเครือข่าย',
      content_markdown: [
        '# PreStudy Major 06',
        '> ปูพื้นฐานโครงสร้างข้อมูลและเครือข่ายคอมพิวเตอร์',
        '',
        '| โครงสร้าง | หลักการทำงาน |',
        '| --- | --- |',
        '| **Stack** | LIFO |',
        '| **Queue** | FIFO |',
      ].join('\n'),
    },
    {
      chunk_id: 'fix-c-1',
      doc_id: 'prestudy_core_04_part_c_interview_demo',
      doc_title: 'PreStudy 04 — ภาค ค สัมภาษณ์และสาธิตการสอน',
      doc_tier: 'core_prestudy',
      exam_part: 'ภาค ค',
      category_id: 'CAT06',
      major_code: null,
      major_slug: null,
      major_name_th: null,
      section_index: 1,
      section_title: 'โครงสร้างคำตอบสัมภาษณ์ STAR',
      content_markdown: [
        '# PreStudy 04',
        '> แนวทางตอบคำถามสัมภาษณ์และเตรียมแผนการสอน 5 ขั้น',
        '',
        '1. **Situation**: บริบทปัญหา',
        '2. **Task**: บทบาทครู',
        '3. **Action**: วิธีแก้ไข',
        '4. **Result**: ผลลัพธ์ต่อผู้เรียน',
      ].join('\n'),
    },
  ];

  return buildDriveImportBundle(mapped, flashcards, {
    version,
    source: 'synthetic-fixture',
    updatedAt: '2026-01-01T00:00:00.000Z',
    setSize: 5,
    partAFullMockCount: 1,
    partAFullMockSize: 15,
    partBFullMockCount: 1,
    partBFullMockSize: 7,
    curriculumChunks: fixtureChunks,
  });
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const SLUG_JSON_RE = /^[a-z0-9][a-z0-9-]*\.json$/;

export function assertValidSlug(id: string, kind: string): string {
  if (!SLUG_RE.test(id)) {
    throw new Error(`Invalid ${kind} slug: ${JSON.stringify(id)} (must match ${SLUG_RE.source})`);
  }
  return id;
}

const FORBIDDEN_OUT_TOP_DIRS = new Set([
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

export function assertSafeBundleOutDir(targetDir: string, flagLabel = '--out'): string {
  const resolvedTarget = resolve(targetDir);
  const resolvedRoot = resolve(ROOT);
  if (resolvedTarget === resolvedRoot || resolvedTarget === dirname(resolvedTarget) || existsSync(join(resolvedTarget, 'package.json'))) {
    throw new Error(
      `${flagLabel} (${resolvedTarget}) cannot target the repo root, filesystem root, or a directory containing package.json.`,
    );
  }
  const rel = relative(resolvedRoot, resolvedTarget);
  if (rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)) {
    const firstSegment = rel.split(sep)[0] ?? '';
    if (FORBIDDEN_OUT_TOP_DIRS.has(firstSegment)) {
      throw new Error(
        `${flagLabel} (${resolvedTarget}) cannot target tracked repository directory '${firstSegment}/'.`,
      );
    }
  }
  return resolvedTarget;
}

function writeBundle(bundle: DriveImportBundle, outDir: string): void {
  const safeOut = assertSafeBundleOutDir(outDir, '--out');
  const tracksDir = join(safeOut, 'tracks');
  if (existsSync(tracksDir)) {
    rmSync(tracksDir, { recursive: true, force: true });
  }
  mkdirSync(tracksDir, { recursive: true });

  const lessonsDir = join(safeOut, 'lessons');
  if (existsSync(lessonsDir)) {
    rmSync(lessonsDir, { recursive: true, force: true });
  }
  if (bundle.lessons?.length) {
    mkdirSync(lessonsDir, { recursive: true });
    for (const lesson of bundle.lessons) {
      assertValidSlug(lesson.lessonId, 'lessonId');
      writeFileSync(join(lessonsDir, `${lesson.lessonId}.json`), `${JSON.stringify(lesson)}\n`);
    }
  }

  writeFileSync(join(safeOut, 'manifest.json'), `${JSON.stringify(bundle.manifest)}\n`);
  writeFileSync(join(safeOut, 'flashcards.json'), `${JSON.stringify(bundle.flashcards)}\n`);
  for (const shard of bundle.tracks) {
    assertValidSlug(shard.trackId, 'trackId');
    writeFileSync(join(tracksDir, `${shard.trackId}.json`), `${JSON.stringify(shard)}\n`);
  }
}

export function exportAdminLessonDocs(bundle: DriveImportBundle, targetDir: string, outDir: string): void {
  const lessons = bundle.lessons ?? [];
  if (!lessons.length) {
    throw new Error('--export-admin-lessons requested, but bundle contains no lessons');
  }
  const resolvedTarget = assertSafeBundleOutDir(targetDir, '--export-admin-lessons');
  const resolvedOut = resolve(outDir);
  const r2LessonsDir = resolve(outDir, 'lessons');
  if (resolvedTarget === resolvedOut || resolvedTarget === r2LessonsDir) {
    throw new Error(
      `--export-admin-lessons (${resolvedTarget}) must be separate from R2 bundle directory (${r2LessonsDir}) to avoid overwriting KruR2LessonFile shards.`,
    );
  }
  mkdirSync(resolvedTarget, { recursive: true });
  for (const file of readdirSync(resolvedTarget)) {
    if (SLUG_JSON_RE.test(file)) {
      rmSync(join(resolvedTarget, file), { force: true });
    }
  }
  for (const lesson of lessons) {
    assertValidSlug(lesson.lessonId, 'lessonId');
    writeFileSync(join(resolvedTarget, `${lesson.lessonId}.json`), `${JSON.stringify(lesson.doc)}\n`);
  }
  console.log(`Exported ${lessons.length} LessonDoc files for Payload Admin -> ${resolvedTarget}`);
}

function readBundleFromDisk(outDir: string): DriveImportBundle {
  const manifestPath = join(outDir, 'manifest.json');
  const flashcardsPath = join(outDir, 'flashcards.json');
  const tracksDir = join(outDir, 'tracks');
  const lessonsDir = join(outDir, 'lessons');

  if (!existsSync(manifestPath)) {
    throw new Error(`Missing manifest: ${manifestPath} (run with --fixture or --source first)`);
  }
  if (!existsSync(flashcardsPath)) {
    throw new Error(`Missing flashcards file: ${flashcardsPath}`);
  }
  if (!existsSync(tracksDir)) {
    throw new Error(`Missing tracks directory: ${tracksDir}`);
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as KruR2Manifest;
  const flashcards = JSON.parse(readFileSync(flashcardsPath, 'utf8')) as KruR2FlashcardsFile;
  const tracks: KruR2TrackShard[] = [];
  for (const file of readdirSync(tracksDir).sort()) {
    if (!file.endsWith('.json')) continue;
    tracks.push(JSON.parse(readFileSync(join(tracksDir, file), 'utf8')) as KruR2TrackShard);
  }

  let lessons: KruR2LessonFile[] | undefined;
  if (existsSync(lessonsDir)) {
    lessons = [];
    for (const file of readdirSync(lessonsDir).sort()) {
      if (!file.endsWith('.json')) continue;
      lessons.push(JSON.parse(readFileSync(join(lessonsDir, file), 'utf8')) as KruR2LessonFile);
    }
  }

  return { manifest, tracks, flashcards, ...(lessons ? { lessons } : {}) };
}

export function buildReleasePrefix(version: string): string {
  if (!RELEASE_VERSION_RE.test(version) || version.includes('..')) {
    throw new Error(
      `Invalid release version tag: ${JSON.stringify(version)} (must match ${RELEASE_VERSION_RE.source} and contain no '..')`,
    );
  }
  return `kru/releases/${version}`;
}

export function applyReleasePrefix(bundle: DriveImportBundle, version?: string): DriveImportBundle {
  const releasePrefix = buildReleasePrefix(version ?? bundle.manifest.version);
  const manifest: ReleaseManifest = {
    ...bundle.manifest,
    releasePrefix,
    tracks: bundle.manifest.tracks.map((t) => ({
      ...t,
      key: `${releasePrefix}/tracks/${assertValidSlug(t.id, 'trackId')}.json`,
    })),
  };
  return { ...bundle, manifest };
}

function resolveBundlePrefix(manifest: ReleaseManifest): string {
  if (manifest.releasePrefix === undefined) return KRU_R2_PREFIX;
  if (!KRU_R2_PREFIX_RE.test(manifest.releasePrefix) || manifest.releasePrefix.includes('..')) {
    throw new Error(
      `Invalid manifest releasePrefix: ${JSON.stringify(manifest.releasePrefix)} (must match ${KRU_R2_PREFIX_RE.source} and contain no '..')`,
    );
  }
  return manifest.releasePrefix;
}

export function verifyImportBundle(bundle: DriveImportBundle): string[] {
  const errors: string[] = [];
  const manifest = bundle.manifest as ReleaseManifest;
  let prefix = KRU_R2_PREFIX;
  if (manifest.releasePrefix !== undefined) {
    if (!KRU_R2_PREFIX_RE.test(manifest.releasePrefix) || manifest.releasePrefix.includes('..')) {
      errors.push(`invalid manifest releasePrefix: ${JSON.stringify(manifest.releasePrefix)}`);
      return errors;
    }
    prefix = manifest.releasePrefix;
  }

  for (const t of manifest.tracks) {
    if (!SLUG_RE.test(t.id)) {
      errors.push(`invalid trackId slug: ${JSON.stringify(t.id)}`);
      continue;
    }
    const expectedKey = `${prefix}/tracks/${t.id}.json`;
    if (t.key !== expectedKey) {
      errors.push(`manifest track ${t.id} key ${JSON.stringify(t.key)} != expected ${JSON.stringify(expectedKey)}`);
    }
  }
  if (errors.length > 0) return errors;

  // Normalize a shallow copy back to kru/live so unedited drive-mapper.ts verifyDriveImportBundle validates all remaining invariants.
  const { releasePrefix: _ignored, ...baseManifest } = manifest;
  const normalizedBundle: DriveImportBundle = {
    ...bundle,
    manifest: {
      ...baseManifest,
      tracks: baseManifest.tracks.map((t) => ({ ...t, key: kruTrackKey(t.id) })),
    },
  };
  return verifyDriveImportBundle(normalizedBundle);
}

function printSummary(bundle: DriveImportBundle, outDir: string): void {
  const manifest = bundle.manifest as ReleaseManifest;
  const byPart = { a: 0, b: 0, c: 0 };
  for (const t of manifest.tracks) {
    byPart[t.partId] += t.questionCount;
  }
  console.log(`Bundle: ${outDir}`);
  console.log(`  version:        ${manifest.version}`);
  console.log(`  releasePrefix:  ${manifest.releasePrefix ?? KRU_R2_PREFIX}`);
  console.log(`  source:         ${manifest.source}`);
  console.log(`  tracks:         ${manifest.tracks.length}`);
  console.log(`  sets:           ${manifest.sets.length}`);
  console.log(`  questions:      ${manifest.totalQuestions} (ภาค ก: ${byPart.a}, ภาค ข: ${byPart.b}, ภาค ค: ${byPart.c})`);
  console.log(`  flashcards:     ${manifest.flashcardCount}`);
  console.log(`  lessons:        ${manifest.lessons?.length ?? 0}`);
}

const BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export const R2_UPLOAD_CONCURRENCY = 4;

export function r2UploadArgvs(bundle: DriveImportBundle, outDir: string, bucket: string, local: boolean): string[][] {
  if (!BUCKET_RE.test(bucket)) {
    throw new Error(`Invalid R2 bucket name: ${bucket}`);
  }
  const prefix = resolveBundlePrefix(bundle.manifest as ReleaseManifest);
  const scopeFlag = local ? '--local' : '--remote';
  const argvs: string[][] = [];
  for (const t of bundle.manifest.tracks) {
    assertValidSlug(t.id, 'trackId');
    argvs.push([
      'wrangler', 'r2', 'object', 'put',
      `${bucket}/${prefix}/tracks/${t.id}.json`,
      '--file', join(outDir, 'tracks', `${t.id}.json`),
      '--content-type', 'application/json',
      scopeFlag,
    ]);
  }
  for (const l of bundle.lessons ?? []) {
    assertValidSlug(l.lessonId, 'lessonId');
    argvs.push([
      'wrangler', 'r2', 'object', 'put',
      `${bucket}/${prefix}/lessons/${l.lessonId}.json`,
      '--file', join(outDir, 'lessons', `${l.lessonId}.json`),
      '--content-type', 'application/json',
      scopeFlag,
    ]);
  }
  argvs.push([
    'wrangler', 'r2', 'object', 'put',
    `${bucket}/${prefix}/flashcards.json`,
    '--file', join(outDir, 'flashcards.json'),
    '--content-type', 'application/json',
    scopeFlag,
  ]);
  // Atomic pointer swap: always publish kru/live/manifest.json last.
  argvs.push([
    'wrangler', 'r2', 'object', 'put',
    `${bucket}/${KRU_R2_MANIFEST_KEY}`,
    '--file', join(outDir, 'manifest.json'),
    '--content-type', 'application/json',
    scopeFlag,
  ]);
  return argvs;
}

export function resolveWranglerBin(): string {
  const candidates = [
    join(ROOT, 'node_modules', '.bin', 'wrangler'),
    join(ROOT, 'apps', 'worker', 'node_modules', '.bin', 'wrangler'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Local wrangler binary not found (checked ${candidates.join(', ')}). Run bun install first.`,
  );
}

function shellQuote(arg: string): string {
  return /^[A-Za-z0-9_./:-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`;
}

export function formatBunxCommand(argv: string[]): string {
  return ['bunx', ...argv.map(shellQuote)].join(' ');
}

export function formatWranglerCommand(argv: string[], wranglerBin?: string): string {
  const bin = wranglerBin ?? resolveWranglerBin();
  const rest = argv[0] === 'wrangler' ? argv.slice(1) : argv;
  return [bin, ...rest].map(shellQuote).join(' ');
}

export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const concurrency = Math.max(1, Math.min(limit, items.length));
  let nextIndex = 0;
  let firstError: unknown;
  let hasError = false;
  const runners = Array.from({ length: concurrency }, async () => {
    while (!hasError) {
      const idx = nextIndex++;
      if (idx >= items.length) return;
      try {
        await worker(items[idx]!, idx);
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
}

const WRANGLER_TIMEOUT_MS = 120_000;
const WRANGLER_MAX_STDOUT_BYTES = 10 * 1024 * 1024;
const WRANGLER_MAX_STDERR_BYTES = 1 * 1024 * 1024;

function runWranglerAsync(
  wranglerBin: string,
  argv: string[],
  cwd: string,
  timeoutMs = WRANGLER_TIMEOUT_MS,
): Promise<void> {
  const args = argv[0] === 'wrangler' ? argv.slice(1) : argv;
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(wranglerBin, args, { stdio: ['ignore', 'pipe', 'pipe'], cwd });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`Remote upload command timed out after ${timeoutMs}ms: ${formatWranglerCommand(argv, wranglerBin)}`));
    }, timeoutMs);
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(err);
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > WRANGLER_MAX_STDOUT_BYTES) {
        child.kill();
        fail(
          new Error(
            `Remote upload command exceeded max stdout (${WRANGLER_MAX_STDOUT_BYTES} bytes): ${formatWranglerCommand(argv, wranglerBin)}`,
          ),
        );
        return;
      }
      stdoutChunks.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes < WRANGLER_MAX_STDERR_BYTES) {
        const keep = chunk.subarray(0, WRANGLER_MAX_STDERR_BYTES - stderrBytes);
        stderrChunks.push(keep);
        stderrBytes += keep.length;
      }
    });
    child.on('error', (err) => {
      fail(new Error(`Failed to execute local wrangler (${wranglerBin}): ${err.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (code === 0) {
        if (stdout.trim()) process.stdout.write(stdout);
        resolvePromise();
      } else {
        const detail = (stderr || stdout).trim().slice(0, 600);
        rejectPromise(
          new Error(
            `Remote upload command failed (exit ${code}): ${formatWranglerCommand(argv, wranglerBin)}${detail ? `\n${detail}` : ''}`,
          ),
        );
      }
    });
  });
}

export async function uploadBundleArgvs(
  argvs: string[][],
  runOne: (argv: string[]) => Promise<void>,
  concurrency = R2_UPLOAD_CONCURRENCY,
): Promise<void> {
  if (argvs.length === 0) return;
  const manifestArgv = argvs[argvs.length - 1]!;
  if (!manifestArgv[4]?.endsWith(`/${KRU_R2_MANIFEST_KEY}`)) {
    throw new Error('Expected manifest.json upload to be the final R2 command');
  }
  const independent = argvs.slice(0, -1);
  await runWithConcurrency(independent, concurrency, async (argv) => {
    await runOne(argv);
  });
  // Strictly publish kru/live/manifest.json only after every immutable release shard, lesson, and flashcards object succeeds.
  await runOne(manifestArgv);
}

function printHelp(): void {
  console.log(`Usage:
  bun run scripts/import-drive-qbank.ts [options]

Options:
  --source <path>                Path to golden_2400.jsonl
  --flashcards <path>            Path to flashcards.jsonl (auto-detected beside --source if omitted)
  --lessons <path>               Path to rag_curriculum_chunks.jsonl (auto-detected beside --source if omitted)
  --export-admin-lessons <dir>   Export raw LessonDoc JSON files for Payload Admin import
  --engine <path>                Path to engine_600m.py (generates MAJOR_01..MAJOR_14)
  --engine-sha256 <hex>          Verify SHA-256 digest of --engine before executing it
  --major-count <n>              Questions per major from engine_600m.py (default: 100)
  --seed <n>                     Deterministic seed for engine_600m.py (default: 42)
  --fixture                      Generate small synthetic fixture (all 24 subtypes + 14 majors)
  --out <dir>                    Output directory (default: .cache/kru-r2)
  --version <str>                Release version tag for kru/releases/<version> (default: drive-v1)
  --verify                       Verify manifest, track shards, flashcards, uniqueness & catalog merge
  --seed-local                   Print safe local R2 upload commands (never touches remote)
  --upload --bucket <name>       Print/guard remote R2 upload (requires --confirm-remote-upload to execute)
  --dry-run                      Print upload commands without executing remote R2 puts
  --confirm-remote-upload        Explicit opt-in required before running remote R2 puts`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  if (args.engineSha256 && !args.engine) {
    throw new Error('--engine-sha256 requires --engine <path>');
  }

  let bundle: DriveImportBundle | undefined;

  if (args.fixture) {
    bundle = applyReleasePrefix(buildSyntheticFixture(args.version), args.version);
    writeBundle(bundle, args.out);
    console.log('Generated synthetic fixture.');
  } else if (args.source) {
    if (!existsSync(args.source)) {
      throw new Error(`--source file not found: ${args.source}`);
    }
    const goldenQuestions = parseJsonlQuestions(readFileSync(args.source, 'utf8'), 'golden', args.source);
    const engineQuestions = args.engine
      ? await loadEngineQuestions(args.engine, args.majorCount, args.seed, args.engineSha256)
      : [];
    const flashcardsPath = args.flashcards ?? (() => {
      const sibling = join(dirname(args.source!), 'flashcards.jsonl');
      return existsSync(sibling) ? sibling : undefined;
    })();
    if (args.flashcards && !existsSync(args.flashcards)) {
      throw new Error(`--flashcards file not found: ${args.flashcards}`);
    }
    const flashcards = flashcardsPath
      ? parseJsonlFlashcards(readFileSync(flashcardsPath, 'utf8'), flashcardsPath)
      : [];

    const lessonsPath = args.lessons ?? (() => {
      const sibling = join(dirname(args.source!), 'rag_curriculum_chunks.jsonl');
      return existsSync(sibling) ? sibling : undefined;
    })();
    if (args.lessons && !existsSync(args.lessons)) {
      throw new Error(`--lessons file not found: ${args.lessons}`);
    }
    const curriculumChunks = lessonsPath
      ? parseJsonlCurriculumChunks(readFileSync(lessonsPath, 'utf8'), lessonsPath)
      : undefined;

    const sourceLabel = [
      'golden_2400.jsonl',
      args.engine ? `engine_600m.py(n=${args.majorCount},seed=${args.seed})` : '',
      flashcardsPath ? 'flashcards.jsonl' : '',
      lessonsPath ? 'rag_curriculum_chunks.jsonl' : '',
    ]
      .filter(Boolean)
      .join('+');

    bundle = applyReleasePrefix(
      buildDriveImportBundle([...goldenQuestions, ...engineQuestions], flashcards, {
        version: args.version,
        source: sourceLabel,
        ...(curriculumChunks ? { curriculumChunks } : {}),
      }),
      args.version,
    );
    writeBundle(bundle, args.out);
    console.log('Imported Drive question bank.');
  } else if (!args.verify && !args.seedLocal && !args.upload && !args.exportAdminLessons) {
    printHelp();
    process.exit(1);
  }

  if (!bundle) {
    bundle = readBundleFromDisk(args.out);
  }

  let verified = false;
  const ensureVerified = (label: string) => {
    if (verified) return;
    const errors = verifyImportBundle(bundle!);
    if (errors.length > 0) {
      throw new Error(`${label} (${errors.length} error(s)):\n- ${errors.slice(0, 30).join('\n- ')}`);
    }
    verified = true;
  };

  if (args.verify || args.fixture || args.source) {
    ensureVerified('Verification FAILED');
    printSummary(bundle, args.out);
    console.log('VERIFIED: manifest, all track shards, flashcards, lessons, uniqueness, and catalog merge OK.');
  }

  if (args.exportAdminLessons) {
    exportAdminLessonDocs(bundle, args.exportAdminLessons, args.out);
  }

  if (args.seedLocal) {
    ensureVerified('Refusing local seed: verification failed');
    const bucket = args.bucket ?? DEFAULT_LOCAL_BUCKET;
    const wranglerBin = resolveWranglerBin();
    const argvs = r2UploadArgvs(bundle, args.out, bucket, true);
    console.log(`\nLocal R2 seed commands (${argvs.length} objects -> ${bucket}, --local only):`);
    for (const argv of argvs) console.log(formatWranglerCommand(argv, wranglerBin));
    console.log('\nNote: Run from apps/worker/ (no remote Cloudflare resources are touched).');
  }

  if (args.upload) {
    if (!args.bucket) {
      throw new Error('--upload requires --bucket <name>');
    }
    ensureVerified('Refusing remote upload: verification failed');
    const wranglerBin = resolveWranglerBin();
    const argvs = r2UploadArgvs(bundle, args.out, args.bucket, false);
    if (args.dryRun || !args.confirmRemoteUpload) {
      console.log(
        `\nDRY RUN — remote R2 upload ${args.dryRun ? 'suppressed by --dry-run' : 'blocked without --confirm-remote-upload'} (${argvs.length} objects -> ${args.bucket}):`,
      );
      for (const argv of argvs) console.log(formatWranglerCommand(argv, wranglerBin));
      process.exit(0);
    }
    const workerCwd = join(ROOT, 'apps/worker');
    await uploadBundleArgvs(argvs, async (argv) => {
      console.log(`> ${formatWranglerCommand(argv, wranglerBin)}`);
      await runWranglerAsync(wranglerBin, argv, workerCwd);
    });
    console.log(`Uploaded ${argvs.length} objects to ${args.bucket} (manifest pointer swapped last).`);
  }
}

if (import.meta.main) {
  main().catch((err: unknown) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}
