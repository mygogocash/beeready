/**
 * Writes the landing page's structured data into apps/app/public/landing-classic.html (the page the
 * site serves at "/"), from the same builder the Expo landing uses, so the two never disagree.
 *
 *   bun scripts/sync-landing-jsonld.ts          rewrite the file
 *   bun scripts/sync-landing-jsonld.ts --check  exit 1 if the file is out of date (CI)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { buildLandingJsonLd, DEFAULT_PUBLIC_CONFIG } from '../apps/app/src/components/landing/data';

const FILE = new URL('../apps/app/public/landing-classic.html', import.meta.url);
const START = '<!-- jsonld:start -->';
const END = '<!-- jsonld:end -->';

export function applyJsonLd(html: string, block: string): string {
  const a = html.indexOf(START);
  const b = html.indexOf(END);
  if (a >= 0 && b > a) return html.slice(0, a) + block + html.slice(b + END.length);
  if (a >= 0 || b >= 0) throw new Error('landing-classic.html has mismatched jsonld markers');
  if (!html.includes('</head>')) throw new Error('landing-classic.html is missing both jsonld markers and </head>');
  return html.replace('</head>', () => `${block}\n</head>`);
}

if (import.meta.main) {
  const json = JSON.stringify(buildLandingJsonLd(DEFAULT_PUBLIC_CONFIG)).replace(/</g, '\\u003c');
  const block = `${START}<script type="application/ld+json">${json}</script>${END}`;

  const html = readFileSync(FILE, 'utf8');
  const next = applyJsonLd(html, block);
  if (next === html) process.exit(0);
  if (process.argv.includes('--check')) {
    console.error('landing-classic.html structured data is out of date: run `bun scripts/sync-landing-jsonld.ts`');
    process.exit(1);
  }
  writeFileSync(FILE, next);
  console.log('landing-classic.html structured data updated');
}
