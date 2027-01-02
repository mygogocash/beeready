import { expect, test } from '@playwright/test';

// The pictures carry width/height attributes for their shape. They must not decide the size: once they
// did, every sticker was 1024px tall, off its place and over the buttons.
test('the landing pictures keep their shape and stay off the first buttons', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const hero = page.locator('.art');
  await expect(hero).toBeVisible();
  const box = (await hero.boundingBox())!;
  const shapes = await page.locator('.art img').evaluateAll((all) =>
    all.map((img) => {
      const i = img as HTMLImageElement;
      return { src: i.getAttribute('src'), drawn: i.offsetWidth / i.offsetHeight, own: Number(i.getAttribute('width')) / Number(i.getAttribute('height')), tall: i.offsetHeight };
    }),
  );
  expect(shapes.length).toBeGreaterThan(3);
  for (const s of shapes) {
    expect(Math.abs(s.drawn - s.own), `${s.src} shape`).toBeLessThan(0.05);
    expect(s.tall, `${s.src} height`).toBeLessThanOrEqual(box.height);
  }
  await page.locator('a[href^="/free"]:visible').first().click({ trial: true, timeout: 5000 });
});
