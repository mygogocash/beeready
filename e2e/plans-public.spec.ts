import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

const status = { enabled: true, card: true, promptpay: false, prices: { month: { list: 45, price: 45 }, year: { list: 540, price: 245 } }, passUntil: null };

/** /plans (L, 2026-12-23): the package page of the LINE mini app. Pick a plan > the usual register page > pay for that plan. */
test.describe('in the LINE mini app', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0 Mobile Safari/537.36 Line/14.10.0 LIFF' });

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
    await expect(page.getByText('สมัครแพ็กเกจรายเดือน 30 วัน')).toBeVisible();
    const name = `buy${Date.now().toString().slice(-9)}${randomUUID().slice(0, 6)}`;
    await page.getByTestId('reg-username').fill(name);
    await page.getByTestId('reg-email').fill(`${name}@example.com`);
    await page.getByTestId('reg-password').fill('honey-pass-123');
    await page.getByTestId('reg-consent').click();
    await page.getByTestId('reg-guardian').click();
    await page.getByTestId('reg-next').click();

    await expect(page).toHaveURL(/\/kru\/checkout\?plan=month/, { timeout: 20_000 });
    await expect(page.getByText('แพ็กเกจรายเดือน · 30 วัน')).toBeVisible();
    // Used once: the next visit to the home page stays there.
    await page.goto('/kru');
    await expect(page.getByTestId('kru-home')).toBeVisible();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    await expect(page).toHaveURL(/\/kru\/?$/);
  });

  test('the free trial card leads to the usual trial sign-up, even after picking a paid plan', async ({ page }) => {
    await page.goto('/plans');
    await page.getByTestId('plans-buy-year').click();
    await expect(page).toHaveURL(/\/register/);
    await expect(page.getByText('สมัครแพ็กเกจรายปี 365 วัน')).toBeVisible();
    await page.goto('/plans');
    await page.getByTestId('plans-buy-free').click();
    await expect(page).toHaveURL(/\/register/);
    await expect(page.getByText(/สมัครเพื่อทดลองใช้ฟรี \d+ วัน/)).toBeVisible();
  });

  test('a mini app link to /plans does not pass through the log-in page', async ({ page }) => {
    await page.goto('/?liff.state=%2Fplans');
    await expect(page).toHaveURL(/\/plans\?liff\.state/);
    await expect(page.getByTestId('kru-public-plans')).toBeVisible();
  });
});

test('any other browser gets the landing page instead of /plans', async ({ page }) => {
  await page.goto('/plans');
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
});

test('home shows all three ภาค; ข and ค have the pill and no link', async ({ page }) => {
  const features = (await (await page.request.get('/api/features')).json()) as { emailVerification?: boolean };
  test.skip(features.emailVerification === true, 'email verification is on: skipping @example.com sign-up');
  await page.goto('/register');
  const name = `part${Date.now().toString().slice(-9)}${randomUUID().slice(0, 6)}`;
  await page.getByTestId('reg-username').fill(name);
  await page.getByTestId('reg-email').fill(`${name}@example.com`);
  await page.getByTestId('reg-password').fill('honey-pass-123');
  await page.getByTestId('reg-consent').click();
  await page.getByTestId('reg-guardian').click();
  await page.getByTestId('reg-next').click();
  // One page (L, 2026-12-24): sign up, then straight into the app.
  await expect(page).toHaveURL(/\/kru\/?$/, { timeout: 20_000 });
  for (const id of ['b', 'c']) {
    await expect(page.getByTestId(`part-soon-${id}`)).toHaveCount(1);
    expect(await page.getByTestId(`part-card-${id}`).evaluate((el) => !!el.closest('a') || el.tagName === 'A')).toBe(false);
  }
  // The next card shows without a swipe.
  await expect.poll(() => page.getByTestId('part-card-b').evaluate((el) => getComputedStyle(el.parentElement!).opacity)).toBe('1');
});

test('the free exam result has one next step, no prices, and leads to a full set without a payment page', async ({ page }) => {
  const features = (await (await page.request.get('/api/features')).json()) as { emailVerification?: boolean };
  test.skip(features.emailVerification === true, 'email verification is on: skipping @example.com sign-up');
  // Graded here: the Worker refuses a round answered faster than a person can read it.
  await page.route('**/api/free-round/grade', async (r) => {
    const { answers } = r.request().postDataJSON() as { answers: number[] };
    await r.fulfill({ json: { results: answers.map((_, i) => ({ questionId: `q${i}`, correct: i < 4, answerIndex: 1 })) } });
  });
  await page.goto('/free');
  await page.getByTestId('cookie-reject').click();
  await expect(page.getByTestId('free-round-countdown')).not.toContainText('--');
  // A package looked at earlier in this browser: the free start must win.
  await page.evaluate(() => localStorage.setItem('beeready.plan-intent', JSON.stringify({ plan: 'year', at: Date.now() })));
  await page.getByTestId('free-round-start').click();
  const count = page.getByTestId('free-round-count');
  const skip = page.getByTestId('free-pre-skip');
  await expect(async () => {
    if (await skip.isVisible()) await skip.click({ timeout: 1000 });
    await expect(count).toBeVisible({ timeout: 300 });
  }).toPass({ timeout: 15_000 });
  for (let i = 0; i < 10; i++) {
    await expect(count).toHaveText(`ข้อ ${i + 1} / 10`);
    // Every choice, picked in turn, stays inside the screen (a long English one used to run off the edge).
    for (let c = 0; c < 4; c++) {
      await page.getByTestId(`free-choice-${c}`).click();
      const right = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('[data-testid^="free-choice-"]')];
        return Math.max(...rows.flatMap((r) => [r, ...r.querySelectorAll('*')]).map((e) => e.getBoundingClientRect().right));
      });
      expect(right, `question ${i + 1}, choice ${c}`).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    }
    await page.getByTestId('free-choice-1').click();
    await page.getByTestId(i === 9 ? 'free-round-submit' : 'free-round-next').click();
  }
  const done = page.getByTestId('free-round-done');
  await expect(done).toBeVisible();
  await expect(page.getByTestId('free-round-signup')).toHaveCount(1);
  await expect(page.getByTestId('free-round-safe')).toContainText('ไม่ต้องใส่บัตร');
  await expect(done).not.toContainText('฿');
  await expect(page.getByTestId('free-about-link')).toHaveAttribute('href', '/');

  const counted = page.waitForRequest((r) => r.url().endsWith('/api/funnel') && r.postDataJSON()?.event === 'free_to_register');
  await page.getByTestId('free-round-signup').click();
  await counted;
  await expect(page).toHaveURL(/\/register/);
  await expect(page.getByText(/สมัครเพื่อทดลองใช้ฟรี \d+ วัน/)).toBeVisible();
  const visited: string[] = [];
  page.on('framenavigated', (f) => f === page.mainFrame() && visited.push(f.url()));
  const name = `free${Date.now().toString().slice(-9)}${randomUUID().slice(0, 6)}`;
  await page.getByTestId('reg-username').fill(name);
  await page.getByTestId('reg-email').fill(`${name}@example.com`);
  await page.getByTestId('reg-password').fill('honey-pass-123');
  await page.getByTestId('reg-consent').click();
  await page.getByTestId('reg-guardian').click();
  await page.getByTestId('reg-next').click();
  // The button promised a full set: sign-up opens the first one, ready to start, not Home.
  await expect(page).toHaveURL(/\/kru\/set\/?\?id=a-full-1$/, { timeout: 20_000 });
  await page.getByTestId('set-start').click();
  await expect(page).toHaveURL(/\/kru\/(practice|exam|attempt|play)/, { timeout: 20_000 });
  expect(visited.filter((u) => /plans|checkout/.test(u))).toEqual([]);
  // Once only: later visits open Home as usual.
  await page.goto('/kru');
  await expect(page.getByTestId('kru-home')).toBeVisible();
  await expect(page).toHaveURL(/\/kru\/?$/);
});
