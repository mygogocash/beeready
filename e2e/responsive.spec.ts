import { expect, test } from '@playwright/test';

const VIEWPORTS = [
  { name: 'fold-344', width: 344, height: 800 },
  { name: 'phone-390', width: 390, height: 844 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'landscape-1024', width: 1024, height: 768 },
  { name: 'desktop-1440', width: 1440, height: 900 },
] as const;

const ROUTES = ['/', '/free', '/kru/login', '/kru/plans', '/kru'] as const;

for (const vp of VIEWPORTS) {
  test.describe(`responsive ${vp.name} (${vp.width}x${vp.height})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    for (const route of ROUTES) {
      test(`${route} has no horizontal overflow`, async ({ page }) => {
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('networkidle').catch(() => undefined);
        await page.evaluate(async () => {
          await document.fonts?.ready;
        });

        const metrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          url: window.location.pathname,
        }));

        expect(
          metrics.scrollWidth,
          `Overflow on ${route} (rendered ${metrics.url}) at ${vp.width}x${vp.height}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
        ).toBeLessThanOrEqual(metrics.innerWidth + 1);
      });
    }
  });
}

test('head metadata includes manifest, theme-color, Open Graph, Twitter card, and reachable og-image', async ({ page, request }) => {
  await page.goto('/kru/login', { waitUntil: 'domcontentloaded' });

  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/icons/apple-touch-icon.png');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#FFF7E0');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /เตรียมสอบครูผู้ช่วย/);

  await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'website');
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /BeeReady/);
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute('content', /เตรียมสอบครูผู้ช่วย/);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/og-image\.png$/);

  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
  await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute('content', /BeeReady/);
  await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute('content', /\/og-image\.png$/);

  const ogRes = await request.get('/og-image.png');
  expect(ogRes.status()).toBe(200);
  expect(ogRes.headers()['content-type']).toContain('image/png');
  const buf = await ogRes.body();
  expect(buf.subarray(1, 4).toString('latin1')).toBe('PNG');
  expect(`${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`).toBe('1200x630');
});

test('kru login preserves visible keyboard focus ring', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/kru/login', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('login-email')).toBeVisible();

  await page.keyboard.press('Tab');
  await page.getByTestId('login-email').focus();
  const outline = await page.getByTestId('login-email').evaluate((el) => {
    const s = window.getComputedStyle(el);
    return { style: s.outlineStyle, width: parseFloat(s.outlineWidth || '0') };
  });
  expect(outline.style).not.toBe('none');
  expect(outline.width).toBeGreaterThanOrEqual(2);
});
