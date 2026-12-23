import { expect, test } from '@playwright/test';

/** The phone app's bottom bar (L, 2026-12-23): one bar over all pages, the same pill on every tab, หน้าแรก blue on study pages. */
test('tab bar: one bar, equal pill, home stays picked on ภาค ก', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    localStorage.setItem('br-tabs', '1');
    localStorage.setItem('bee-cookie-consent', JSON.stringify({ necessary: true, analytics: false, marketing: false, at: Date.now() }));
  });
  await page.goto('/login');
  const headers = { origin: baseURL! };
  const id = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const signUp = await page.request.post('/api/auth/sign-up/email', { headers, data: { name: 'nav', email: `tab-bar-${id}@example.com`, password: 'honey-pass-123' } });
  const { user } = (await signUp.json()) as { user: { id: string } };
  const profile = { expectUserId: user.id, nickname: `nav${id.slice(-9)}`, fullName: 'นิด ใจดี', birthday: null, avatar: { id: 'bee', color: '#F6B23E' }, notebook: { goal: '', why: '', affirmation: '' } };
  expect((await page.request.put('/api/kru/profile', { headers, data: profile })).status()).toBe(200);

  await page.goto('/kru');
  const bar = page.getByTestId('kru-tab-bar');
  const pill = page.getByTestId('tab-pill');
  const picked = bar.locator('[role=tab][aria-selected=true]');
  await expect(bar).toHaveCount(1);
  // The same element must live through the page changes, or the pill cannot glide.
  await bar.evaluate((e) => e.setAttribute('data-first', '1'));
  for (const [icon, path] of [['heart', '/kru/saved'], ['bell', '/kru/notifications'], ['user', '/kru/profile'], ['home-arch', '/kru']] as const) {
    await page.getByTestId(`tab-${icon}`).click();
    await expect(page).toHaveURL(new RegExp(`${path}/?$`));
    await expect(bar).toHaveCount(1);
    await expect(bar).toHaveAttribute('data-first', '1');
    await expect(picked).toHaveCount(1);
    await expect(async () => {
      const [b, p, t] = [(await bar.boundingBox())!, (await pill.boundingBox())!, (await picked.locator('svg').first().boundingBox())!];
      expect(p.width).toBeCloseTo(114, 0);
      expect(p.y - b.y).toBeCloseTo(8, 0);
      // Settled: the icon and its name are inside the pill, and the pill inside the bar.
      expect(t.x - p.x).toBeGreaterThan(10);
      expect(t.x - p.x).toBeLessThan(24);
      expect(p.x - b.x).toBeGreaterThanOrEqual(7.5);
      expect(b.x + b.width - p.x - p.width).toBeGreaterThanOrEqual(7.5);
    }).toPass({ timeout: 3000 });
  }
  await page.goto('/kru/part?id=a');
  await expect(picked).toHaveAttribute('data-testid', 'tab-home-arch');
  await picked.click();
  await expect(page).toHaveURL(/\/kru\/?$/);
});
