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
