import { expect, test, type Page } from '@playwright/test';

/** Top and bottom of an element on the screen. */
const box = async (page: Page, id: string) => {
  const b = (await page.getByTestId(id).boundingBox())!;
  return { top: b.y, bottom: b.y + b.height };
};

// L approved 2027-01-02: on a short phone the open cookie card covers neither "เริ่มทำ" nor "ข้ามข้อนี้".
for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 664 }]) {
  test(`start and skip stay above the open cookie card at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/free');
    await expect(page.getByTestId('cookie-banner')).toBeVisible();
    await expect.poll(async () => (await box(page, 'free-round-start')).bottom).toBeLessThan((await box(page, 'cookie-banner')).top - 8);
    await page.getByTestId('free-round-start').click();
    for (let i = 1; i <= 4; i++) {
      await expect(page.getByTestId('free-prescreen-count')).toHaveText(`${i} / 4`);
      expect((await box(page, 'free-pre-skip')).bottom).toBeLessThan((await box(page, 'cookie-banner')).top);
      if (i < 4) await page.getByTestId('free-pre-skip').click();
    }
    // Once answered, the page is as it was: skip under the question again.
    await page.getByTestId('cookie-reject').click();
    await expect.poll(async () => (await box(page, 'free-pre-skip')).top).toBeGreaterThan((await box(page, 'free-prescreen-count')).bottom + 100);
  });
}
