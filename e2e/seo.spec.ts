import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, test } from '@playwright/test';

test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone-360', 'same HTML and SEO metadata on every screen'));

/**
 * Every public page that search engines may list (the sitemap) must have its own title, its own
 * description and a canonical that points at itself, and a new public route must be in the sitemap
 * or in robots.txt's Disallow list. Add a page to src/lib/page-meta.ts when this fails.
 */
test('every sitemap page has its own title, description and canonical', async ({ page, request }) => {
  const xml = await (await request.get('/sitemap.xml')).text();
  const paths = [...xml.matchAll(/<loc>https:\/\/beeready\.ing([^<]*)<\/loc>/g)].map((m) => m[1] || '/');
  expect(paths.length).toBeGreaterThan(5);

  const titles = new Map<string, string>();
  const descriptions = new Map<string, string>();
  for (const path of paths) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('head > title'), `${path}: one <title>`).toHaveCount(1);
    await expect(page.locator('meta[name="description"]'), `${path}: one description`).toHaveCount(1);
    await expect(page.locator('link[rel="canonical"]'), `${path}: one canonical`).toHaveCount(1);

    const title = await page.title();
    const description = (await page.locator('meta[name="description"]').getAttribute('content')) ?? '';
    const canonical = (await page.locator('link[rel="canonical"]').getAttribute('href')) ?? '';
    expect(title.length, `${path}: title`).toBeGreaterThan(10);
    expect(description.length, `${path}: description`).toBeGreaterThan(40);
    expect(canonical, `${path}: canonical`).toBe(`https://beeready.ing${path === '/' ? '/' : path}`);
    expect(titles.get(title), `${path}: title also used by ${titles.get(title)}`).toBeUndefined();
    expect(descriptions.get(description), `${path}: description also used by ${descriptions.get(description)}`).toBeUndefined();
    titles.set(title, path);
    descriptions.set(description, path);
  }
});

test('the home page carries structured data in its source', async ({ request }) => {
  const html = await (await request.get('/')).text();
  expect(html).toContain('application/ld+json');
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the free exam page has its text in its source, without waiting for the API', async ({ page }) => {
    await page.goto('/free');
    const intro = page.getByTestId('free-round-intro');
    await expect(intro).toContainText('ข้อสอบครู ฟรี 10 ข้อ');
    await expect(intro).toContainText('แนวข้อสอบครูผู้ช่วย ภาค ก พร้อมเฉลยตอนจบ');
    await expect(intro).toContainText('เริ่มทำ');
    const jsonLd = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(jsonLd.join()).toContain('"@type":"LearningResource"');
  });
});

test('a public route is either in the sitemap or disallowed in robots.txt', async ({ request }) => {
  const xml = await (await request.get('/sitemap.xml')).text();
  const robots = await (await request.get('/robots.txt')).text();
  const files = readdirSync(resolve(process.cwd(), 'apps/app/src/app/(public)')).filter((f) => /\.tsx$/.test(f) && !f.startsWith('_'));
  expect(files.length).toBeGreaterThan(3);
  for (const f of files) {
    const route = `/${f.replace(/\.tsx$/, '')}`;
    const listed = xml.includes(`<loc>https://beeready.ing${route}</loc>`) || new RegExp(`^Disallow: ${route}$`, 'm').test(robots) || new RegExp(`^Disallow: /kru${route}$`, 'm').test(robots);
    expect(listed, `${route} is not in sitemap.xml or disallowed in robots.txt`).toBe(true);
  }
});
