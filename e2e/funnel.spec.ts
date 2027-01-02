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

/** The platform tags kept on the device. */
const kept = (page: Page) => page.evaluate(() => [localStorage.getItem('beeready.ref'), localStorage.getItem('beeready.utm')]);

async function signUp(page: Page) {
  const name = `fn${Date.now().toString().slice(-9)}${randomUUID().slice(0, 6)}`;
  await page.getByTestId('reg-username').fill(name);
  await page.getByTestId('reg-email').fill(`${name}@example.com`);
  await page.getByTestId('reg-password').fill('honey-pass-123');
  await page.getByTestId('reg-consent').click();
  await page.getByTestId('reg-guardian').click();
  await page.getByTestId('reg-next').click();
  await expect(page.getByTestId('kru-home')).toBeVisible({ timeout: 20_000 });
}

// L (2027-01-02): every visit is counted with its platform and nothing saved on the device; the
// platform is kept, and saved with the account, only for people who accept.
for (const choice of ['accept', 'refuse', 'no answer'] as const) {
  test(`landing page to a finished sign-up, cookies: ${choice}`, async ({ page }) => {
    const features = (await (await page.request.get('/api/features')).json()) as { emailVerification?: boolean };
    test.skip(features.emailVerification === true, 'email verification is on: skipping @example.com sign-up');
    const sent = steps(page);
    const sources: unknown[] = [];
    page.on('request', (r) => void (r.url().endsWith('/api/kru/source') && sources.push(r.postDataJSON())));
    await page.goto('/?ref=e2e-test&utm_source=e2e');
    await expect.poll(() => sent).toEqual(['visit:e2e-test']);
    expect(await kept(page)).toEqual([null, null]);
    if (choice === 'accept') await page.locator('#ckyes').click();
    if (choice === 'refuse') await page.locator('#ckno').click();
    const tag = choice === 'accept' ? ['e2e-test', '{"utm_source":"e2e"}'] : [null, null];
    expect(await kept(page)).toEqual(tag);

    await page.locator('a[href^="/register"]:visible').first().click();
    await page.waitForURL(/\/register/);
    if (choice === 'no answer') await page.getByTestId('cookie-banner').evaluate((e) => (e.style.display = 'none')); // out of the way, unanswered
    await signUp(page);
    // The anonymous counts know the platform during the whole visit.
    expect(sent).toEqual(['visit:e2e-test', 'landing_cta:e2e-test', 'register_start:e2e-test', 'register_done:e2e-test']);
    await page.waitForLoadState('networkidle');
    expect(sources).toEqual(choice === 'accept' ? [{ ref: 'e2e-test', utmSource: 'e2e' }] : []);
    expect(await kept(page)).toEqual(tag);
    if (choice !== 'accept') return;

    // A later visit still knows it.
    await page.goto('/kru/lesson?id=a-en-grammar');
    const groups = page.getByTestId('lesson-quiz-card').getByRole('radiogroup');
    await expect(groups).toHaveCount(5);
    for (let i = 0; i < 5; i++) await groups.nth(i).getByRole('radio').first().click();
    await page.getByTestId('quiz-check').click();
    await expect(page.getByTestId('quiz-score')).toBeVisible();
    expect(sent.slice(4)).toEqual(['lesson_start:e2e-test', 'quiz_done:e2e-test']);
  });
}

test('the kept tag follows the cookie choice made on the next page, and a change of mind', async ({ page }) => {
  await page.goto('/ig');
  await page.locator('a[href^="/register"]:visible').first().click();
  await page.waitForURL(/\/register/);
  await page.getByTestId('cookie-accept').click();
  expect(await kept(page)).toEqual(['ig', null]);
  // Only "วิเคราะห์การใช้งาน" on, marketing off: kept as well. Off: removed.
  await page.goto('/');
  for (const on of [true, false]) {
    await page.locator('[data-cookies]:visible').first().click();
    await page.locator('#cka').setChecked(on);
    await page.locator('#ckm').setChecked(false);
    await page.locator('#cks').click();
    expect((await kept(page))[0]).toBe(on ? 'ig' : null);
  }
});

test('the optional cookie switches start off, so saving without choosing allows nothing', async ({ page }) => {
  await page.goto('/?ref=e2e-test');
  await page.locator('#ckset').click();
  await expect(page.locator('#cka')).not.toBeChecked();
  await expect(page.locator('#ckm')).not.toBeChecked();
  await page.locator('#cks').click();
  expect(await kept(page)).toEqual([null, null]);

  await page.evaluate(() => localStorage.clear());
  await page.goto('/free?ref=e2e-test');
  await page.getByTestId('cookie-banner').getByText('ตั้งค่า', { exact: true }).click();
  await expect(page.getByRole('switch', { name: 'วิเคราะห์การใช้งาน' })).not.toBeChecked();
  await expect(page.getByRole('switch', { name: 'การตลาด' })).not.toBeChecked();
  await page.getByTestId('cookie-save').click();
  await expect(page.getByTestId('cookie-toast')).toBeVisible();
  expect(await kept(page)).toEqual([null, null]);
});

test('a tag saved before this rule is removed unless cookies were accepted', async ({ page }) => {
  for (const path of ['/', '/free', '/register']) {
    await page.goto('/robots.txt');
    for (const choice of ['essential', 'all']) {
      await page.evaluate((c) => {
        localStorage.setItem('beeready.ref', 'old-tag');
        localStorage.setItem('beeready.utm', '{"utm_source":"old"}');
        localStorage.setItem('bee.consent.v1', JSON.stringify({ v: 1, choice: c, at: Date.now() }));
      }, choice);
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      expect((await kept(page))[0], `${path} ${choice}`).toBe(choice === 'all' ? 'old-tag' : null);
    }
  }
});

test('a LINE link on the landing page is counted', async ({ page, context }) => {
  const sent = steps(page);
  await context.route(/line\.me/, (r) => r.fulfill({ body: 'line' }));
  await page.goto('/');
  await page.locator('a[href^="https://line.me/"]:visible').first().click();
  await expect.poll(() => sent).toContain('line_click:');
});

test('a visit is counted once, on the page a link opens', async ({ page }) => {
  const sent = steps(page);
  for (const path of ['/', '/free', '/register']) {
    sent.length = 0;
    await page.goto(path);
    await expect.poll(() => sent, path).toContain('visit:');
    await page.reload({ waitUntil: 'networkidle' });
    expect(sent.filter((s) => s.startsWith('visit')), `${path} after a reload`).toHaveLength(1);
  }
  // From one of our own pages to another: not a new visit.
  await page.goto('/');
  sent.length = 0;
  await page.locator('a[href^="/free"]:visible').first().click();
  await page.waitForURL(/\/free/);
  await page.waitForLoadState('networkidle');
  expect(sent.filter((s) => s.startsWith('visit'))).toEqual([]);
});

for (const [path, tag] of [['/ig', 'ig'], ['/FB/', 'fb'], ['/yt?utm_source=yt&utm_medium=social', 'yt']] as const) {
  test(`the short link ${path} is the landing page, counted as ${tag}, with a clean address`, async ({ page }) => {
    const sent = steps(page);
    await page.goto(path);
    await expect.poll(() => sent).toEqual([`visit:${tag}`]);
    expect(new URL(page.url()).search).toBe('');
    await expect(page).toHaveTitle(/BeeReady/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://beeready.ing/');
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://beeready.ing/');
    await page.locator('a[href^="/register"]:visible').first().click();
    await expect.poll(() => sent).toEqual([`visit:${tag}`, `landing_cta:${tag}`, `register_start:${tag}`]);
    expect(page.url()).not.toContain('ref=');
  });
}

test('the tag goes along when sign-in with Google moves to another browser', async ({ browser, baseURL }) => {
  // Google sign-in is off on a local Worker.
  const googleOn = (page: Page) =>
    page.route('**/api/features', async (r) => {
      const res = await r.fetch();
      await r.fulfill({ response: res, json: { ...(await res.json()), google: true } });
    });
  const inApp = await browser.newContext({
    baseURL,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.0.0',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await inApp.newPage();
  await googleOn(page);
  await page.goto('/ig');
  await page.evaluate(() => (location.href = '/login'));
  await page.waitForURL(/\/login/);
  await page.getByTestId('signin-google').click();
  await page.getByTestId('in-app-copy').click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain('/login?ref=ig');
  await inApp.close();

  const other = await browser.newContext({ baseURL });
  const next = await other.newPage();
  await next.goto(link);
  await expect.poll(() => next.url()).not.toContain('ref=');
  await next.getByTestId('cookie-accept').click();
  expect((await kept(next))[0]).toBe('ig');
  await other.close();
});
