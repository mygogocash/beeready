// Screenshots of / and /practice at phone and tablet sizes (headless Chromium via Playwright).
// Usage: node tools/screens.mjs <base-url> <out-dir>
import { chromium } from '@playwright/test';

const [base = 'http://localhost:8787', out = '.'] = process.argv.slice(2);
const viewports = {
  phone: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  tablet: { width: 1024, height: 768, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const executablePath = process.env.PW_CHROMIUM || process.env.CHROME || undefined;
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  headless: true,
});
try {
  for (const [name, vp] of Object.entries(viewports)) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: vp.deviceScaleFactor,
      isMobile: vp.isMobile,
      hasTouch: vp.hasTouch,
    });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${base}/`, { waitUntil: 'networkidle' });
      await page.screenshot({ path: `${out}/home-${name}.png` });
      await page.goto(`${base}/practice`, { waitUntil: 'networkidle' });
      // answer question 1 and move to 2
      const choices = page.locator('[role="radio"]');
      if ((await choices.count()) > 2) await choices.nth(2).click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${out}/practice-${name}.png` });
      const fonts = await page.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts].map((f) => `${f.family} ${f.weight} ${f.status}`);
      });
      console.log(name, { fonts, errors });
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
