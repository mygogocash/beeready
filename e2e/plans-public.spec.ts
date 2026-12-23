import { expect, test } from '@playwright/test';

const status = { enabled: true, card: true, promptpay: false, prices: { month: { list: 45, price: 45 }, year: { list: 540, price: 245 } }, passUntil: null };

/** /plans (L, 2026-12-23): pick a plan > register > pay for that plan, with no word about the free trial on the way. */
test('a plan picked on /plans is still picked after registering', async ({ page }) => {
  const features = (await (await page.request.get('/api/features')).json()) as { emailVerification?: boolean };
  test.skip(features.emailVerification === true, 'email verification is on: skipping @example.com sign-up');
  await page.route('**/api/billing/status', (r) => r.fulfill({ json: status }));

  await page.goto('/plans');
  await expect(page.getByTestId('plans-month-price')).toContainText('45');
  await expect(page.getByTestId('public-plans-landing')).toBeVisible();
  await expect(page.getByTestId('public-plans-line')).toBeVisible();
  await page.getByTestId('plans-buy-month').click();

  await expect(page).toHaveURL(/\/register/);
  await expect(page.getByText('สมัครสมาชิก แพ็กเกจรายเดือน')).toBeVisible();
  // What the buyer sees: /plans, with its trial card, stays in the DOM hidden behind this screen.
  expect(await page.locator('body').innerText()).not.toContain('ฟรี');
  const name = `buy${Date.now().toString().slice(-9)}`;
  await page.getByTestId('reg-username').fill(name);
  await page.getByTestId('reg-email').fill(`${name}@example.com`);
  await page.getByTestId('reg-password').fill('password123');
  await page.getByTestId('reg-consent').click();
  await page.getByTestId('reg-guardian').click();
  await page.getByTestId('reg-next').click();

  await expect(page).toHaveURL(/\/kru\/checkout\?plan=month/, { timeout: 20_000 });
  await expect(page.getByText('แพ็กเกจรายเดือน · 30 วัน')).toBeVisible();
  // Used once: the next visit to the home page stays there.
  await page.goto('/kru');
  await expect(page.getByTestId('kru-home')).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page).toHaveURL(/\/kru\/?$/);
});

test('the free trial card leads to the usual trial sign-up, even after picking a paid plan', async ({ page }) => {
  await page.goto('/plans');
  await page.getByTestId('plans-buy-year').click();
  await expect(page.getByText('สมัครสมาชิก แพ็กเกจรายปี')).toBeVisible();
  await page.goto('/plans');
  await page.getByTestId('plans-buy-free').click();
  await expect(page).toHaveURL(/\/register/);
  await expect(page.getByText(/สมัครเพื่อทดลองใช้ฟรี \d+ วัน/)).toBeVisible();
});
