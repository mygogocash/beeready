/**
 * Cloudflare's static assets answer a "+" in a path with a redirect to its %2B form, and answer that
 * with the same redirect again, so a file such as `+not-found-<hash>.js` can never be loaded: every
 * unknown URL then showed the generic error screen instead of the 404 page. After the web export,
 * rename every file under _expo whose name has a "+" (Expo Router's `+not-found` chunk) and rewrite
 * the file names that point at it. Route names such as "+not-found" (no hash, no extension) stay.
 *
 * Usage: bun scripts/rename-plus-chunks.ts <dist dir>
 */
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else if (entry.isFile()) out.push(p);
  }
  return out;
}

export function renamePlusChunks(dist: string): Array<[string, string]> {
  const renames: Array<[string, string]> = [];
  const planned: Array<{ fromPath: string; toPath: string; name: string; next: string }> = [];
  const seenDest = new Set<string>();
  for (const p of walk(join(dist, '_expo'))) {
    const name = basename(p);
    if (!name.includes('+')) continue;
    const next = name.replaceAll('+', '_');
    const toPath = join(dirname(p), next);
    if (existsSync(toPath) || seenDest.has(toPath)) {
      throw new Error(`Refusing to overwrite existing chunk on rename: ${name} -> ${next} (${toPath})`);
    }
    seenDest.add(toPath);
    planned.push({ fromPath: p, toPath, name, next });
  }
  for (const item of planned) {
    renameSync(item.fromPath, item.toPath);
    renames.push([item.name, item.next]);
  }
  if (renames.length === 0) return renames;
  for (const p of walk(dist)) {
    if (!/\.(html|js|json|map)$/.test(p)) continue;
    let text = readFileSync(p, 'utf8');
    let changed = false;
    for (const [from, to] of renames) {
      if (text.includes(from)) {
        text = text.replaceAll(from, to);
        changed = true;
      }
    }
    if (changed) writeFileSync(p, text);
  }
  return renames;
}

if (import.meta.main) {
  const dist = process.argv[2];
  if (!dist) throw new Error('usage: rename-plus-chunks.ts <dist dir>');
  const r = renamePlusChunks(dist);
  console.log(`renamed ${r.length} file(s) with a "+" in the name`);
}
