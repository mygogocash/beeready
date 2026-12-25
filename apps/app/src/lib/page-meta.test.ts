// @ts-nocheck — bun:test types are not installed for the Expo app's tsc; this file only runs under `bun test`.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import { buildLandingJsonLd, DEFAULT_PUBLIC_CONFIG, PART_A_LESSON_COUNT } from '../components/landing/data';
import { metaFor } from './page-meta';

const read = (f: string) => readFileSync(new URL(`../../public/${f}`, import.meta.url), 'utf8');

describe('page meta', () => {
  test('public pages have their own title, description and canonical', () => {
    const paths = ['/free', '/about', '/faq', '/contact', '/kru/privacy', '/kru/terms', '/login', '/register'];
    const titles = paths.map((p) => metaFor(p).meta.title);
    expect(new Set(titles).size).toBe(paths.length);
    expect(metaFor('/privacy').url).toBe('https://beeready.ing/kru/privacy');
    expect(metaFor('/landing').url).toBe('https://beeready.ing/');
    expect(metaFor('/about/').url).toBe('https://beeready.ing/about');
  });
  test('shell pages stay out of search results and robots.txt blocks the plans page', () => {
    expect(metaFor('/free-rank').meta.noindex).toBe(true);
    expect(metaFor('/kru/plans').meta.noindex).toBe(true);
    expect(metaFor('/about').meta.noindex).toBeUndefined();
    expect(read('robots.txt')).toContain('Disallow: /kru/plans');
    expect(read('_headers')).toMatch(/\/kru\/plans\n\s+X-Robots-Tag: noindex/);
  });
  test('no exam dates in any title or description', () => {
    for (const p of ['/landing', '/free', '/about', '/faq', '/contact', '/login', '/register']) {
      const { title, description } = metaFor(p).meta;
      expect(`${title} ${description}`).not.toMatch(/25(69|70)|ม\.ค\.|ธ\.ค\./);
    }
  });
});

describe('landing page source (what search engines and AI crawlers read)', () => {
  const html = read('landing-classic.html');
  test('has structured data that matches the builder', () => {
    const json = JSON.stringify(buildLandingJsonLd(DEFAULT_PUBLIC_CONFIG)).replace(/</g, '\\u003c');
    expect(html).toContain(`<script type="application/ld+json">${json}</script>`);
  });
  test('carries no sample dates or countdown numbers', () => {
    expect(html).not.toMatch(/ร่าง รอเช็ก/);
    expect(html).not.toMatch(/\d{1,2} (ม\.ค\.|ธ\.ค\.) 25(69|70)/);
    expect(html).toContain('<b id="d">--</b>');
  });
  test('lesson counts match the catalog', () => {
    expect(PART_A_LESSON_COUNT).toBe(22);
    expect(html).toContain('ภาค ก ครบ 3 วิชา 22 บทเรียน');
  });
});

describe('llms files only claim what is live', () => {
  for (const f of ['llms.txt', 'llms-full.txt']) {
    test(f, () => {
      const t = read(f);
      expect(t).not.toMatch(/Android|แอป iOS|iOS \(/);
      expect(t).not.toMatch(/12 lessons|\(4 lessons\)/);
      expect(t).toMatch(/22/);
    });
  }
});
