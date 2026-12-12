/** Verify the synthetic question bank and the exact public representation used by the publisher. */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Catalog, type KeyedPack, catalogPackPaths, contentProblems, isPackPath, notFixtureQuestions, publicPackJson } from '../packages/shared/src';

// A file path, not URL.pathname: a checkout path with a space (or other escaped character) stays as it is.
const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = join(root, 'content/fixture');
const check = process.argv.includes('--check');
const generated = Bun.spawnSync([process.execPath, join(root, 'scripts/make-fixture.ts'), ...(check ? ['--check'] : [])], { stdio: ['ignore', 'inherit', 'inherit'] });
if (generated.exitCode !== 0) process.exit(generated.exitCode);

const catalog = await Bun.file(join(fixture, 'catalog.json')).json() as Catalog;
const paths = catalogPackPaths(catalog);
const packs = new Map<string, KeyedPack>();
for (const path of paths) {
  if (!isPackPath(path)) throw new Error(`Invalid fixture path: ${path}`);
  packs.set(path, await Bun.file(join(fixture, path)).json() as KeyedPack);
}
const problems = [
  ...contentProblems(catalog, (path) => packs.get(path), 'keyed'),
  ...contentProblems(catalog, (path) => packs.has(path) ? JSON.parse(publicPackJson(packs.get(path)!)) : undefined, 'public'),
  ...[...packs.values()].flatMap(notFixtureQuestions).map((id) => `Question ${id} is not synthetic`),
];

const listed = new Set(['fixture/catalog.json', ...paths.map((p) => `fixture${p}`)]);
for (const entry of readdirSync(join(root, 'content'), { recursive: true, withFileTypes: true })) {
  if (entry.isDirectory()) continue;
  const path = join(entry.parentPath, entry.name).slice(join(root, 'content').length + 1);
  if (!listed.has(path)) problems.push(`Unexpected file in content/: ${path}`);
}
if (existsSync(join(root, 'apps/app/public/packs'))) problems.push('Remove static app packs from apps/app/public/packs');
if (problems.length) throw new Error(problems.join('\n'));
console.log(`Checked ${packs.size} synthetic packs and their public representations`);
