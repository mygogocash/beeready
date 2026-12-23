/**
 * Cloudflare's static assets answer a "+" in a path with a redirect to its %2B form, and answer that
 * with the same redirect again, so a file such as `+not-found-<hash>.js` can never be loaded: every
 * unknown URL then showed the generic error screen instead of the 404 page. After the web export,
 * rename every file under _expo whose name has a "+" (Expo Router's `+not-found` chunk) and rewrite
 * the file names that point at it. Route names such as "+not-found" (no hash, no extension) stay.
 *
 * Usage: bun scripts/rename-plus-chunks.ts <dist dir>
 */
import { readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

export function renamePlusChunks(dist: string): Array<[string, string]> {
  const renames: Array<[string, string]> = [];
  for (const p of walk(join(dist, '_expo'))) {
    const name = p.slice(p.lastIndexOf('/') + 1);
    if (!name.includes('+')) continue;
    const next = name.replaceAll('+', '_');
    renameSync(p, join(p.slice(0, p.lastIndexOf('/')), next));
    renames.push([name, next]);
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
