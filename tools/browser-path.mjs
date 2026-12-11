// Plain-browser path on a deployed URL: load /, wait for hydration, read the status line,
// tap the LINE button, record where the browser is sent (stops at access.line.me).
import puppeteer from 'puppeteer-core';
const [base] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(e.message));
await page.setRequestInterception(true);
let lineUrl = null;
page.on('request', (r) => {
  if (r.url().startsWith('https://access.line.me/')) { lineUrl = r.url(); return r.abort(); }
  r.continue();
});
await page.goto(`${base}/`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => performance.getEntriesByName('bee:hydrated').length > 0, { timeout: 15000 });
const text = await page.evaluate(() => document.body.innerText);
console.log('page text:\n' + text.split('\n').filter(Boolean).slice(0, 12).map((l) => '  ' + l).join('\n'));
const btn = await page.evaluateHandle(() => [...document.querySelectorAll('[role="button"],button')].find((b) => /LINE/.test(b.innerText)));
const t0 = Date.now();
await btn.click();
for (let i = 0; i < 50 && !lineUrl; i++) await new Promise((r) => setTimeout(r, 100));
console.log('redirect after', Date.now() - t0, 'ms');
if (lineUrl) {
  const u = new URL(lineUrl);
  const q = Object.fromEntries(u.searchParams);
  console.log('LINE authorize:', u.origin + u.pathname, { client_id: q.client_id, scope: q.scope, code_challenge_method: q.code_challenge_method, redirect_uri: q.redirect_uri, state: q.state ? 'present' : 'missing' });
} else console.log('no redirect to access.line.me');
const cookies = (await page.cookies()).map((c) => `${c.name} httpOnly=${c.httpOnly} secure=${c.secure} sameSite=${c.sameSite}`);
console.log('cookies:', cookies);
console.log('console errors:', errors);
await browser.close();
