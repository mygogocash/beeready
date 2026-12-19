/**
 * Offline importer & verifier for the ครูผู้ช่วย Google Drive Golden Seed question bank.
 *
 * Reads:
 *   - golden_2400.jsonl  (2,400 questions across CAT01–CAT06, 24 subtypes, 13-field contract)
 *   - engine_600m.py     (optional procedural generator for MAJOR_01–MAJOR_14)
 *   - flashcards.jsonl   (optional active-recall flashcards; auto-detected next to --source)
 *
 * Writes gitignored R2-ready shards into `.cache/kru-r2/` (never commits them, never touches remote):
 *   - <out>/manifest.json           -> R2 key `kru/live/manifest.json`
 *   - <out>/flashcards.json         -> R2 key `kru/live/flashcards.json`
 *   - <out>/tracks/<trackId>.json   -> R2 key `kru/live/tracks/<trackId>.json`
 *
 * Usage:
 *   bun run qbank:fixture
 *   bun run qbank:verify
 *   bun run qbank:seed:local
 *   bun run scripts/import-drive-qbank.ts --source <golden.jsonl> [--engine <engine_600m.py>] [--major-count 100] [--seed 42] [--out .cache/kru-r2] [--verify]
 *   bun run scripts/import-drive-qbank.ts --upload --bucket <name> [--confirm-remote-upload]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { KruFlashcard } from '../packages/shared/src/kru/api';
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
  KRU_R2_FLASHCARDS_KEY,
  KRU_R2_MANIFEST_KEY,
  type KruR2FlashcardsFile,
  type KruR2Manifest,
  type KruR2TrackShard,
  kruTrackKey,
} from '../packages/shared/src/kru/r2-schema';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = join(ROOT, '.cache/kru-r2');
const DEFAULT_LOCAL_BUCKET = 'beeready-kru-content-dev';

interface CliArgs {
  source?: string;
  flashcards?: string;
  engine?: string;
  majorCount: number;
  seed: number;
  fixture: boolean;
  out: string;
  verify: boolean;
  seedLocal: boolean;
  upload: boolean;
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
      case '--engine':
        args.engine = resolve(next());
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

function loadEngineQuestions(enginePath: string, majorCount: number, seed: number): MappedDriveQuestion[] {
  if (!existsSync(enginePath)) {
    throw new Error(`engine script not found: ${enginePath}`);
  }
  if (majorCount === 0) return [];

  const all: MappedDriveQuestion[] = [];
  for (const major of KRU_MAJORS) {
    const proc = spawnSync(
      'python3',
      [enginePath, '--sample', '--track', major.code, '--count', String(majorCount), '--seed', String(seed)],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    if (proc.error) {
      throw new Error(`Failed to execute engine_600m.py for ${major.code}: ${proc.error.message}`);
    }
    if (proc.status !== 0) {
      throw new Error(
        `engine_600m.py exited ${proc.status} for ${major.code}: ${(proc.stderr || proc.stdout).trim().slice(0, 400)}`,
      );
    }
    const mapped = parseJsonlQuestions(proc.stdout, 'engine', `engine_600m.py (${major.code})`);
    if (mapped.length !== majorCount) {
      throw new Error(`engine_600m.py (${major.code}) returned ${mapped.length} questions, expected ${majorCount}`);
    }
    all.push(...mapped);
  }
  return all;
}

function buildSyntheticFixture(version: string): DriveImportBundle {
  const mapped: MappedDriveQuestion[] = [];
  const answerKeys = ['ก', 'ข', 'ค', 'ง'] as const;

  let seq = 1;
  for (const key of Object.keys(DRIVE_CATEGORY_SUBTYPE_MAP)) {
    const [categoryId, subType] = key.split('::') as [string, string];
    const ansKey = answerKeys[(seq - 1) % 4]!;
    const choices = { ก: 'ตัวเลือก ก', ข: 'ตัวเลือก ข', ค: 'ตัวเลือก ค', ง: 'ตัวเลือก ง' };
    const record = {
      id: `FIXTURE-${categoryId}-${subType}-${String(seq).padStart(3, '0')}`,
      exam_part: categoryId === 'CAT06' ? 'ภาค ค' : categoryId === 'CAT04' || categoryId === 'CAT05' ? 'ภาค ข' : 'ภาค ก',
      category_id: categoryId,
      category_name: `หมวดทดสอบ ${categoryId}`,
      sub_type: subType,
      difficulty: ((seq - 1) % 5) + 1,
      question: `[Fixture] คำถามทดสอบ ${categoryId} / ${subType}`,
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

  for (const major of KRU_MAJORS) {
    const ansKey = answerKeys[(seq - 1) % 4]!;
    const choices = { ก: 'ตัวเลือก ก', ข: 'ตัวเลือก ข', ค: 'ตัวเลือก ค', ง: 'ตัวเลือก ง' };
    const record = {
      id: `FIXTURE-${major.code}-001`,
      exam_part: 'ภาค ข',
      category_id: major.code,
      category_name: `วิชาเอก${major.shortTitle}`,
      sub_type: `${major.id.replace('-', '')}_fixture`,
      difficulty: 3,
      question: `[Fixture] คำถามวิชาเอก${major.title}`,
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

  return buildDriveImportBundle(mapped, flashcards, {
    version,
    source: 'synthetic-fixture',
    updatedAt: '2026-01-01T00:00:00.000Z',
    setSize: 5,
    partAFullMockCount: 1,
    partAFullMockSize: 15,
    partBFullMockCount: 1,
    partBFullMockSize: 7,
  });
}

function writeBundle(bundle: DriveImportBundle, outDir: string): void {
  const tracksDir = join(outDir, 'tracks');
  if (existsSync(tracksDir)) {
    rmSync(tracksDir, { recursive: true, force: true });
  }
  mkdirSync(tracksDir, { recursive: true });

  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(bundle.manifest, null, 2)}\n`);
  writeFileSync(join(outDir, 'flashcards.json'), `${JSON.stringify(bundle.flashcards, null, 2)}\n`);
  for (const shard of bundle.tracks) {
    writeFileSync(join(tracksDir, `${shard.trackId}.json`), `${JSON.stringify(shard, null, 2)}\n`);
  }
}

function readBundleFromDisk(outDir: string): DriveImportBundle {
  const manifestPath = join(outDir, 'manifest.json');
  const flashcardsPath = join(outDir, 'flashcards.json');
  const tracksDir = join(outDir, 'tracks');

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

  return { manifest, tracks, flashcards };
}

function printSummary(bundle: DriveImportBundle, outDir: string): void {
  const byPart = { a: 0, b: 0, c: 0 };
  for (const t of bundle.manifest.tracks) {
    byPart[t.partId] += t.questionCount;
  }
  console.log(`Bundle: ${outDir}`);
  console.log(`  version:        ${bundle.manifest.version}`);
  console.log(`  source:         ${bundle.manifest.source}`);
  console.log(`  tracks:         ${bundle.manifest.tracks.length}`);
  console.log(`  sets:           ${bundle.manifest.sets.length}`);
  console.log(`  questions:      ${bundle.manifest.totalQuestions} (ภาค ก: ${byPart.a}, ภาค ข: ${byPart.b}, ภาค ค: ${byPart.c})`);
  console.log(`  flashcards:     ${bundle.manifest.flashcardCount}`);
}

const BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

function r2UploadArgvs(bundle: DriveImportBundle, outDir: string, bucket: string, local: boolean): string[][] {
  if (!BUCKET_RE.test(bucket)) {
    throw new Error(`Invalid R2 bucket name: ${bucket}`);
  }
  const scopeFlag = local ? '--local' : '--remote';
  const argvs: string[][] = [];
  for (const t of bundle.manifest.tracks) {
    argvs.push([
      'wrangler', 'r2', 'object', 'put',
      `${bucket}/${kruTrackKey(t.id)}`,
      '--file', join(outDir, 'tracks', `${t.id}.json`),
      '--content-type', 'application/json',
      scopeFlag,
    ]);
  }
  argvs.push([
    'wrangler', 'r2', 'object', 'put',
    `${bucket}/${KRU_R2_FLASHCARDS_KEY}`,
    '--file', join(outDir, 'flashcards.json'),
    '--content-type', 'application/json',
    scopeFlag,
  ]);
  argvs.push([
    'wrangler', 'r2', 'object', 'put',
    `${bucket}/${KRU_R2_MANIFEST_KEY}`,
    '--file', join(outDir, 'manifest.json'),
    '--content-type', 'application/json',
    scopeFlag,
  ]);
  return argvs;
}

function formatBunxCommand(argv: string[]): string {
  return ['bunx', ...argv.map((a) => (/^[A-Za-z0-9_./:-]+$/.test(a) ? a : JSON.stringify(a)))].join(' ');
}

function printHelp(): void {
  console.log(`Usage:
  bun run scripts/import-drive-qbank.ts [options]

Options:
  --source <path>           Path to golden_2400.jsonl
  --flashcards <path>       Path to flashcards.jsonl (auto-detected beside --source if omitted)
  --engine <path>           Path to engine_600m.py (generates MAJOR_01..MAJOR_14)
  --major-count <n>         Questions per major from engine_600m.py (default: 100)
  --seed <n>                Deterministic seed for engine_600m.py (default: 42)
  --fixture                 Generate small synthetic fixture (all 24 subtypes + 14 majors)
  --out <dir>               Output directory (default: .cache/kru-r2)
  --version <str>           Manifest version tag (default: drive-v1)
  --verify                  Verify manifest, track shards, flashcards, uniqueness & catalog merge
  --seed-local              Print safe local R2 upload commands (never touches remote)
  --upload --bucket <name>  Print/guard remote R2 upload (requires --confirm-remote-upload to execute)
  --confirm-remote-upload   Explicit opt-in required before running remote R2 puts`);
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  let bundle: DriveImportBundle | undefined;

  if (args.fixture) {
    bundle = buildSyntheticFixture(args.version);
    writeBundle(bundle, args.out);
    console.log('Generated synthetic fixture.');
  } else if (args.source) {
    if (!existsSync(args.source)) {
      throw new Error(`--source file not found: ${args.source}`);
    }
    const goldenQuestions = parseJsonlQuestions(readFileSync(args.source, 'utf8'), 'golden', args.source);
    const engineQuestions = args.engine ? loadEngineQuestions(args.engine, args.majorCount, args.seed) : [];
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

    const sourceLabel = [
      'golden_2400.jsonl',
      args.engine ? `engine_600m.py(n=${args.majorCount},seed=${args.seed})` : '',
      flashcardsPath ? 'flashcards.jsonl' : '',
    ]
      .filter(Boolean)
      .join('+');

    bundle = buildDriveImportBundle([...goldenQuestions, ...engineQuestions], flashcards, {
      version: args.version,
      source: sourceLabel,
    });
    writeBundle(bundle, args.out);
    console.log('Imported Drive question bank.');
  } else if (!args.verify && !args.seedLocal && !args.upload) {
    printHelp();
    process.exit(1);
  }

  if (!bundle) {
    bundle = readBundleFromDisk(args.out);
  }

  if (args.verify || args.fixture || args.source) {
    const errors = verifyDriveImportBundle(bundle);
    if (errors.length > 0) {
      throw new Error(`Verification FAILED (${errors.length} error(s)):\n- ${errors.slice(0, 30).join('\n- ')}`);
    }
    printSummary(bundle, args.out);
    console.log('VERIFIED: manifest, all track shards, flashcards, uniqueness, and catalog merge OK.');
  }

  if (args.seedLocal) {
    const bucket = args.bucket ?? DEFAULT_LOCAL_BUCKET;
    const argvs = r2UploadArgvs(bundle, args.out, bucket, true);
    console.log(`\nLocal R2 seed commands (${argvs.length} objects -> ${bucket}, --local only):`);
    for (const argv of argvs) console.log(formatBunxCommand(argv));
    console.log('\nNote: Run from apps/worker/ (no remote Cloudflare resources are touched).');
  }

  if (args.upload) {
    if (!args.bucket) {
      throw new Error('--upload requires --bucket <name>');
    }
    const argvs = r2UploadArgvs(bundle, args.out, args.bucket, false);
    if (!args.confirmRemoteUpload) {
      console.log(`\nDRY RUN — remote R2 upload blocked without --confirm-remote-upload (${argvs.length} objects -> ${args.bucket}):`);
      for (const argv of argvs) console.log(formatBunxCommand(argv));
      process.exit(0);
    }
    const errors = verifyDriveImportBundle(bundle);
    if (errors.length > 0) {
      throw new Error(`Refusing remote upload: verification failed with ${errors.length} error(s)`);
    }
    for (const argv of argvs) {
      console.log(`> ${formatBunxCommand(argv)}`);
      const proc = spawnSync('bunx', argv, { stdio: 'inherit', cwd: join(ROOT, 'apps/worker') });
      if (proc.error) {
        throw new Error(`Failed to execute bunx: ${proc.error.message}`);
      }
      if (proc.status !== 0) {
        throw new Error(`Remote upload command failed (exit ${proc.status}): ${formatBunxCommand(argv)}`);
      }
    }
    console.log(`Uploaded ${argvs.length} objects to ${args.bucket}.`);
  }
}

try {
  main();
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
