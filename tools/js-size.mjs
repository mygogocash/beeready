// First-load JavaScript per page of the Expo web export, gzip and Brotli, without a server.
// For each HTML page, every <script src> it loads is compressed here (gzip level 6, Brotli level 4,
// about what the Workers edge does on the fly) and summed. REPORT.md's numbers were taken with curl
// against the live edge; this reads apps/app/dist directly, so before/after can be compared on any
// machine. Usage: node tools/js-size.mjs [dist=apps/app/dist] [page ...]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const [distArg = 'apps/app/dist', ...pages] = process.argv.slice(2);
const dist = path.resolve(distArg);

function htmlFiles(dir, prefix = '') {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name.startsWith('_') || name === 'assets' || name === 'packs' ? [] : htmlFiles(full, `${prefix}/${name}`);
    return name.endsWith('.html') ? [`${prefix}/${name}`] : [];
  });
}

const route = (file) => file.replace(/\/index\.html$/, '/').replace(/\.html$/, '') || '/';
const files = htmlFiles(dist).filter((f) => !/\/(404|\+not-found|_sitemap)\.html$/.test(f));
const wanted = pages.length ? files.filter((f) => pages.includes(route(f))) : files;
const cache = new Map();
function sizes(src) {
  if (!cache.has(src)) {
    const body = readFileSync(path.join(dist, src.replace(/^\//, '')));
    cache.set(src, {
      raw: body.length,
      gzip: gzipSync(body, { level: 6 }).length,
      br: brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }).length,
    });
  }
  return cache.get(src);
}

const rows = wanted
  .map((file) => {
    const html = readFileSync(path.join(dist, file), 'utf8');
    const scripts = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
    const total = { raw: 0, gzip: 0, br: 0 };
    for (const s of scripts) for (const [k, v] of Object.entries(sizes(s))) total[k] += v;
    return { page: route(file), scripts: scripts.length, ...total, html: gzipSync(html, { level: 6 }).length };
  })
  .sort((a, b) => a.page.localeCompare(b.page));

const kb = (n) => `${Math.round(n / 1000)} KB`; // KB = 1000 bytes, as in REPORT.md
console.log('| Page | Scripts | JS raw | JS gzip | JS br | HTML gzip |');
console.log('|---|---|---|---|---|---|');
for (const r of rows) console.log(`| \`${r.page}\` | ${r.scripts} | ${kb(r.raw)} | ${kb(r.gzip)} | ${kb(r.br)} | ${kb(r.html)} |`);
