import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Catalog, KeyedPack, QuestionPack } from '@beeready/shared';
import { type Page, expect, test } from '@playwright/test';

/**
 * Onboarding → practice (one unit lesson) → mock exam → results, as a brand-new guest.
 * Selectors are the testIDs (data-testid on web) listed in the screens contract.
 */

const id = (page: Page, testId: string) => page.getByTestId(testId);

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${test.info().project.name}-${name}.png`, fullPage: false });
}

function examDateIn(days: number): string {
  const d = new Date(Date.now() + 7 * 3600_000 + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

test('guest: onboarding → lesson → mock exam → results', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  // A new visitor is sent to onboarding before anything renders.
  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome$/);

  // Onboarding: intro → exam → date → start mode → daily goal.
  await id(page, 'onboarding-next').click();
  await id(page, 'exam-option-ocsc-a-bachelor').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'date-input').fill(examDateIn(100));
  await shot(page, '01-onboarding-date');
  await id(page, 'onboarding-next').click();
  await id(page, 'start-scratch').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'goal-20').click();
  await id(page, 'onboarding-next').click();

  // Home: countdown, streak, readiness, and the first unit to start.
  await expect(page).toHaveURL(/\/$/);
  await expect(id(page, 'stat-days')).toContainText(/\d/);
  await expect(id(page, 'stat-streak')).toBeVisible();
  await expect(id(page, 'stat-readiness')).toBeVisible();
  await shot(page, '02-home');
  await id(page, 'unit-start').first().click();

  // Lesson (practice mode): Check is disabled until an answer is picked; feedback after each check.
  await expect(page).toHaveURL(/\/lesson\?unit=/);
  await expect(id(page, 'lesson-progress')).toBeVisible();
  for (let i = 0; i < 20; i++) {
    if (await id(page, 'lesson-summary').isVisible()) break;
    await expect(id(page, 'check-button')).toBeDisabled();
    await id(page, 'choice-0').click();
    await expect(id(page, 'check-button')).toBeEnabled();
    await id(page, 'check-button').click();
    await expect(id(page, 'feedback-sheet')).toBeVisible();
    await expect(id(page, 'feedback-correct').or(id(page, 'feedback-wrong'))).toBeVisible();
    if (i === 0) await shot(page, '03-lesson-feedback');
    await id(page, 'continue-button').click();
  }
  await expect(id(page, 'lesson-summary')).toBeVisible();
  await shot(page, '04-lesson-summary');
  await id(page, 'summary-done').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(id(page, 'stat-streak')).toContainText('1');

  // Mock exam from the practice tab.
  await id(page, 'tab-practice').click();
  await expect(page).toHaveURL(/\/practice$/);
  await id(page, 'mock-start-mock-1').click();
  await expect(page).toHaveURL(/\/exam\?id=mock-1/);
  await id(page, 'exam-start').click();
  await expect(id(page, 'exam-timer')).toContainText(/\d+:\d\d/);

  // Simulate a newer catalog between loading a mock and reopening the page. Its changed mock
  // path is deliberately unavailable so an accidental upgrade would fail to resume.
  await page.route('**/packs/catalog.json', async (route) => {
    const response = await route.fetch();
    const next = await response.json() as Catalog;
    next.version = 999_999_999;
    for (const exam of next.exams) {
      for (const mock of exam.mocks ?? []) mock.pack = mock.pack.replace(/\.v\d+\.json$/, '.v999999999.json');
    }
    await route.fulfill({ response, json: next });
  });
  await page.reload();
  await expect(id(page, 'exam-timer')).toContainText(/\d+:\d\d/);
  await page.unroute('**/packs/catalog.json');
  for (let q = 0; q < 5; q++) {
    await id(page, `choice-${q % 4}`).click();
    if (q === 2) await id(page, 'exam-flag').click();
    await id(page, 'exam-next').click();
  }
  await shot(page, '05-exam');
  // Jump with the question grid: a side panel on tablet, a sheet on phone.
  const gridButton = id(page, 'exam-grid-button');
  if (await gridButton.isVisible()) await gridButton.click();
  await id(page, 'grid-cell-10').click();
  await id(page, 'choice-1').click();
  await shot(page, '06-exam-grid-jump');

  await id(page, 'exam-submit').click();
  await expect(id(page, 'submit-confirm')).toBeVisible();
  await shot(page, '07-exam-confirm');
  await id(page, 'submit-confirm').click();

  // Results: score, per-subject scores, weak topics, share.
  await expect(page).toHaveURL(/\/results\?id=/);
  await expect(id(page, 'results-score')).toContainText(/\d+\s*\/\s*30/);
  for (const s of ['analytic', 'english', 'civil']) await expect(id(page, `results-subject-${s}`)).toBeVisible();
  await expect(id(page, 'share-button')).toBeVisible();
  await shot(page, '08-results');

  // The server recorded both sets (not only the optimistic state on the device).
  await expect
    .poll(async () => {
      const res = await page.request.get('/api/progress');
      return res.ok() ? ((await res.json()) as { totals: { attempts: number; mocks: number } }).totals : null;
    })
    .toMatchObject({ attempts: 2, mocks: 1 });
  const pending = await page.evaluate(() => JSON.parse(localStorage.getItem('bee.store.v1') ?? '{}').pending?.length ?? -1);
  expect(pending).toBe(0);

  expect(errors, errors.join('\n')).toEqual([]);
});

/**
 * What the browser can download carries no answer key: the packs (field by field), the app's
 * scripts (searched for every fixture explanation), the retired v1 packs, and the check
 * API, which answers practice questions only.
 */
test('answer key stays on the server', async ({ page }) => {
  const root = path.join(__dirname, '..');
  const catalogResponse = await page.request.get('/packs/catalog.json');
  expect(catalogResponse.status()).toBe(200);
  const catalog = await catalogResponse.json() as Catalog;
  const exam = catalog.exams.find((e) => e.available)!;
  const packPaths = [...exam.subjects!.map((s) => s.pack), ...exam.mocks!.map((m) => m.pack)];
  const fixture = JSON.parse(readFileSync(path.join(root, 'content/fixture/catalog.json'), 'utf8')) as Catalog;
  const explanations = fixture.exams.flatMap((e) => [...(e.subjects ?? []), ...(e.mocks ?? [])]).flatMap(({ pack: p }) =>
    (JSON.parse(readFileSync(path.join(root, 'content/fixture', p), 'utf8')) as KeyedPack).questions.map((q) => q.explanation),
  );

  for (const p of packPaths) {
    const res = await page.request.get(p);
    expect(res.status(), p).toBe(200);
    const text = await res.text();
    expect(text, p).not.toMatch(/"(answerIndex|explanation)"\s*:/);
    expect((JSON.parse(text) as QuestionPack).questions.length, p).toBeGreaterThan(0);
  }
  for (const old of ['/packs/ocsc-a/analytic.v1.json', '/packs/ocsc-a/mock-1.v1.json', '/packs/sample-5.json']) {
    expect((await page.request.get(old)).status(), old).toBe(404);
  }

  // Every script the first page loads.
  await page.goto('/welcome');
  const scripts = await page.locator('script[src]').evaluateAll((els) => els.map((e) => (e as HTMLScriptElement).src));
  expect(scripts.length).toBeGreaterThan(0);
  const bodies = [await (await page.request.get('/welcome')).text()];
  for (const src of scripts) bodies.push(await (await page.request.get(src)).text());
  const leaked = explanations.filter((x) => bodies.some((b) => b.includes(x) || b.includes(JSON.stringify(x).slice(1, -1))));
  expect(leaked).toEqual([]);

  // The check API needs a session, answers practice questions, and never a mock exam's.
  await expect.poll(async () => (await page.request.get('/api/me')).json()).toMatchObject({ user: { isAnonymous: true } });
  const practice = await page.request.get('/api/check?q=ana-001&c=0');
  expect(practice.status()).toBe(200);
  expect(Object.keys(await practice.json()).sort()).toEqual(['answerIndex', 'choice', 'correct', 'explanation', 'questionId']);
  const mockCheck = await page.request.get('/api/check?q=m1-01&c=0');
  expect(mockCheck.status()).toBe(404);
});

test('catalog loading can retry after an unavailable release', async ({ page }) => {
  let restore!: () => void;
  const wait = new Promise<void>((resolve) => { restore = resolve; });
  await page.route('**/packs/catalog.json', async (route) => {
    await wait;
    await route.fulfill({ status: 503, json: { error: 'content_unavailable' } });
  });
  await page.goto('/welcome');
  await expect(page.getByText('กำลังโหลดรายการข้อสอบ…')).toBeVisible();
  await shot(page, 'content-loading');
  restore();
  await expect(page.getByText('โหลดรายการข้อสอบไม่สำเร็จ')).toBeVisible();
  await shot(page, 'content-retry');
  await page.unroute('**/packs/catalog.json');
  await page.getByText('ลองอีกครั้ง', { exact: true }).click();
  await expect(page.getByText('โหลดรายการข้อสอบไม่สำเร็จ')).toHaveCount(0);
  await id(page, 'onboarding-next').click();
  await expect(id(page, 'exam-option-ocsc-a-bachelor')).toBeVisible();
});
