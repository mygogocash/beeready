// Plain-browser path on a deployed URL: load /, wait for hydration, read the status line,
// tap the LINE button, record where the browser is sent (stops at access.line.me).
// Usage: node tools/browser-path.mjs <base-url>
import { chromium } from '@playwright/test';

const [base = 'http://localhost:8787'] = process.argv.slice(2);
const executablePath = process.env.PW_CHROMIUM || process.env.CHROME || undefined;
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  headless: true,
});
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    let lineUrl = null;
    await page.route('https://access.line.me/**', (route) => {
      lineUrl = route.request().url();
      return route.abort();
    });
    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => performance.getEntriesByName('bee:hydrated').length > 0, { timeout: 15000 });
    const text = await page.evaluate(() => document.body.innerText);
    console.log('page text:\n' + text.split('\n').filter(Boolean).slice(0, 12).map((l) => '  ' + l).join('\n'));
    const btn = page.locator('[role="button"],button').filter({ hasText: /LINE/ }).first();
    const t0 = Date.now();
    await btn.click();
    for (let i = 0; i < 50 && !lineUrl; i++) await page.waitForTimeout(100);
    console.log('redirect after', Date.now() - t0, 'ms');
    if (lineUrl) {
      const u = new URL(lineUrl);
      const q = Object.fromEntries(u.searchParams);
      console.log('LINE authorize:', u.origin + u.pathname, { client_id: q.client_id, scope: q.scope, code_challenge_method: q.code_challenge_method, redirect_uri: q.redirect_uri, state: q.state ? 'present' : 'missing' });
    } else console.log('no redirect to access.line.me');
    const cookies = (await context.cookies()).map((c) => `${c.name} httpOnly=${c.httpOnly} secure=${c.secure} sameSite=${c.sameSite}`);
    console.log('cookies:', cookies);
    console.log('console errors:', errors);
  } finally {
    await context.close();
  }
} finally {
  await browser.close();
}
