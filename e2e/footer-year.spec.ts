import { expect, test } from '@playwright/test';

// The exported HTML is older than the visitor's year after every new year: the page must still load
// without React drawing it again (error 418), and the footer must show the current year.
test('the footer shows the current year with no hydration error, years after the build', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date('2031-03-01T05:00:00Z'));
  await page.goto('/register');
  await expect(page.getByTestId('byline').first()).toHaveText('© 2031 BeeReady by Formula L');
  expect(errors).toEqual([]);
  await page.goto('/');
  await expect(page.locator('.bot .by')).toHaveText('© 2031 BeeReady by Formula L');
});
