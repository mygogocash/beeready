/**
 * Writes the packs the browser downloads (apps/app/public/packs) from the source packs with their
 * answer key (content/packs), through toPublicPack(): no answers, no explanations.
 *
 *   bun run packs          # write; also removes public pack files the catalog no longer lists
 *   bun run packs --check  # exit 1 if a public pack is missing, stale or carries answer fields
 *
 * The app's export:web runs it first, so a deploy always serves packs that match content/packs.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Catalog, type KeyedPack, toPublicPack } from '../packages/shared/src/content';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTENT = join(ROOT, 'content');
const PUBLIC = join(ROOT, 'apps/app/public');
const check = process.argv.includes('--check');

const catalog = JSON.parse(readFileSync(join(PUBLIC, 'packs/catalog.v1.json'), 'utf8')) as Catalog;
const paths = catalog.exams.flatMap((e) => [...(e.subjects ?? []).map((s) => s.pack), ...(e.mocks ?? []).map((m) => m.pack)]);

const problems: string[] = [];
const wanted = new Set<string>();
for (const path of paths) {
  const source = join(CONTENT, path);
  const target = join(PUBLIC, path);
  wanted.add(target);
  if (!existsSync(source)) {
    problems.push(`missing source ${relative(ROOT, source)} for catalog pack ${path}`);
    continue;
  }
  const text = `${JSON.stringify(toPublicPack(JSON.parse(readFileSync(source, 'utf8')) as KeyedPack), null, 2)}\n`;
  const current = existsSync(target) ? readFileSync(target, 'utf8') : null;
  if (current === text) continue;
  if (check) problems.push(`${relative(ROOT, target)} is ${current === null ? 'missing' : 'out of date'}: run \`bun run packs\``);
  else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
    console.log(`wrote ${relative(ROOT, target)}`);
  }
}

// Question packs the catalog no longer lists (an older version, a removed mock) must not stay public.
for (const dir of new Set(paths.map((p) => dirname(join(PUBLIC, p))))) {
  for (const file of readdirSync(dir)) {
    const full = join(dir, file);
    if (!file.endsWith('.json') || wanted.has(full)) continue;
    if (check) problems.push(`${relative(ROOT, full)} is not in the catalog: run \`bun run packs\` to remove it`);
    else {
      rmSync(full);
      console.log(`removed ${relative(ROOT, full)}`);
    }
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
if (check) console.log(`public packs match content/packs (${paths.length} packs)`);
