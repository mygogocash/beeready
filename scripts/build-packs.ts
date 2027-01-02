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
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Catalog, type KeyedPack, toPublicPack } from '../packages/shared/src/content';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAFE_PACK_PATH_RE = /^packs\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)*\.json$/;

function resolveCatalogPackPaths(
  rawPath: string,
  contentDir: string,
  publicDir: string,
  packsRoot: string,
  catalogPath: string,
): { source: string; target: string } {
  if (typeof rawPath !== 'string' || rawPath.length === 0 || rawPath.includes('\\') || rawPath.includes('\0')) {
    throw new Error(`Unsafe catalog pack path: ${JSON.stringify(rawPath)}`);
  }
  const relPath = rawPath.startsWith('/') ? rawPath.slice(1) : rawPath;
  if (
    isAbsolute(relPath) ||
    !SAFE_PACK_PATH_RE.test(relPath) ||
    relPath.split('/').some((seg) => seg === '.' || seg === '..')
  ) {
    throw new Error(`Unsafe catalog pack path: ${JSON.stringify(rawPath)}`);
  }
  const contentRoot = resolve(contentDir);
  const publicRoot = resolve(publicDir);
  const packsDir = resolve(packsRoot);
  const source = resolve(contentRoot, relPath);
  const target = resolve(publicRoot, relPath);
  if (!source.startsWith(`${contentRoot}${sep}`) || !target.startsWith(`${packsDir}${sep}`) || target === resolve(catalogPath)) {
    throw new Error(`Catalog pack path escapes allowed directory: ${JSON.stringify(rawPath)}`);
  }
  return { source, target };
}

export interface SyncPacksResult {
  packCount: number;
  written: string[];
  removed: string[];
  problems: string[];
}

export function syncPacks(options: { root?: string; check?: boolean } = {}): SyncPacksResult {
  const root = options.root ?? ROOT;
  const contentDir = join(root, 'content');
  const publicDir = join(root, 'apps/app/public');
  const packsRoot = join(publicDir, 'packs');
  const catalogPath = join(packsRoot, 'catalog.v1.json');
  const check = options.check ?? false;

  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as Catalog;
  const paths = catalog.exams.flatMap((e) => [...(e.subjects ?? []).map((s) => s.pack), ...(e.mocks ?? []).map((m) => m.pack)]);

  const problems: string[] = [];
  const written: string[] = [];
  const removed: string[] = [];
  const wanted = new Set<string>();
  for (const path of paths) {
    const { source, target } = resolveCatalogPackPaths(path, contentDir, publicDir, packsRoot, catalogPath);
    wanted.add(target);
    if (!existsSync(source)) {
      problems.push(`missing source ${relative(root, source)} for catalog pack ${path}`);
      continue;
    }
    const text = `${JSON.stringify(toPublicPack(JSON.parse(readFileSync(source, 'utf8')) as KeyedPack))}\n`;
    const current = existsSync(target) ? readFileSync(target, 'utf8') : null;
    if (current === text) continue;
    if (check) problems.push(`${relative(root, target)} is ${current === null ? 'missing' : 'out of date'}: run \`bun run packs\``);
    else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
      written.push(relative(root, target));
    }
  }

  // Question packs the catalog no longer lists (an older version, a removed mock or exam) must not stay public.
  // Walk public/packs recursively so removed exam directories are caught and missing new exam directories never throw ENOENT.
  const walkOrphans = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walkOrphans(full);
        if (!check && readdirSync(full).length === 0) {
          rmSync(full, { recursive: true, force: true });
        }
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.json') || full === catalogPath || wanted.has(full)) continue;
      if (check) problems.push(`${relative(root, full)} is not in the catalog: run \`bun run packs\` to remove it`);
      else {
        rmSync(full);
        removed.push(relative(root, full));
      }
    }
  };
  if (existsSync(packsRoot)) {
    walkOrphans(packsRoot);
  }

  return { packCount: paths.length, written, removed, problems };
}

if (import.meta.main) {
  const result = syncPacks({ check: process.argv.includes('--check') });
  for (const rel of result.written) console.log(`wrote ${rel}`);
  for (const rel of result.removed) console.log(`removed ${rel}`);
  if (result.problems.length) {
    console.error(result.problems.join('\n'));
    process.exit(1);
  }
  if (process.argv.includes('--check')) console.log(`public packs match content/packs (${result.packCount} packs)`);
}
