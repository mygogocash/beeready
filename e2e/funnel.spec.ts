import { randomUUID } from 'node:crypto';

import { expect, test, type Page } from '@playwright/test';

/** The step counts a page sends (POST /api/funnel), as "step:ref". Only names and tags, nothing about the visitor. */
function steps(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'POST' || !r.url().endsWith('/api/funnel')) return;
    const b = r.postDataJSON() as { event: string; ref?: string };
    sent.push(`${b.event}:${b.ref ?? ''}`);
  });
  return sent;
}

test('a tagged visit is counted from the landing page to a finished sign-up and a lesson quiz', async ({ page }) => {
  const features = (await (await page.request.get('/api/features')).json()) as { emailVerification?: boolean };
  test.skip(features.emailVerification === true, 'email verification is on: skipping @example.com sign-up');
  const sent = steps(page);
  await page.goto('/?ref=e2e-test');
  await page.locator('a[href^="/register"]:visible').first().click();
  const name = `fn${Date.now().toString().slice(-9)}${randomUUID().slice(0, 6)}`;
  await page.getByTestId('reg-username').fill(name);
  await page.getByTestId('reg-email').fill(`${name}@example.com`);
  await page.getByTestId('reg-password').fill('honey-pass-123');
  await page.getByTestId('reg-consent').click();
  await page.getByTestId('reg-guardian').click();
  await page.getByTestId('reg-next').click();
  await expect(page.getByTestId('kru-home')).toBeVisible({ timeout: 20_000 });
  expect(sent).toEqual(['landing_cta:e2e-test', 'register_start:e2e-test', 'register_done:e2e-test']);

  await page.goto('/kru/lesson?id=a-en-grammar');
  const quiz = page.getByTestId('lesson-quiz-card');
  const groups = quiz.getByRole('radiogroup');
  await expect(groups).toHaveCount(5);
  for (let i = 0; i < 5; i++) await groups.nth(i).getByRole('radio').first().click();
  await page.getByTestId('quiz-check').click();
  await expect(page.getByTestId('quiz-score')).toBeVisible();
  expect(sent.slice(3)).toEqual(['lesson_start:e2e-test', 'quiz_done:e2e-test']);
});

test('a LINE link on the landing page is counted', async ({ page, context }) => {
  const sent = steps(page);
  await context.route(/line\.me/, (r) => r.fulfill({ body: 'line' }));
  await page.goto('/');
  await page.locator('a[href^="https://line.me/"]:visible').first().click();
  await expect.poll(() => sent).toContain('line_click:');
});
