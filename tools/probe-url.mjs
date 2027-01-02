// Loads the app with LIFF-style query/hash params in headless Chromium and records every history
// mutation, so we can see whether Expo Router rewrites the URL before/while LIFF reads it.
// Usage: node tools/probe-url.mjs <base-url>   (uses @playwright/test)
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:8787';
const cases = [
  '/?liff.state=%2Fpractice%3Fpack%3Dsample-5&foo=1#access_token=AT&context_token=CT&feature_token=FT&id_token=IT&client_id=123',
  '/?code=abc&state=xyz&liffClientId=123&liffRedirectUri=https%3A%2F%2Fexample.com%2F',
  '/practice?liff.state=%2F',
];
const executablePath = process.env.PW_CHROMIUM || process.env.CHROME || undefined;
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  headless: true,
});
try {
  for (const path of cases) {
    const page = await browser.newPage();
    try {
      const errors = [];
      page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(`${m.type()}: ${m.text()}`));
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      await page.addInitScript(() => {
        window.__historyLog = [];
        for (const fn of ['pushState', 'replaceState']) {
          const orig = history[fn].bind(history);
          history[fn] = (state, title, url) => {
            window.__historyLog.push({ fn, url: String(url), before: location.href, t: Math.round(performance.now()) });
            return orig(state, title, url);
          };
        }
      });
      const url = base + path;
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.waitForTimeout(1500);
      const result = await page.evaluate(() => ({
        finalHref: location.href,
        liffBoot: window.__BEE_LIFF_BOOT__,
        history: window.__historyLog,
      }));
      console.log(JSON.stringify({ loaded: url, ...result, errors }, null, 2));
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
