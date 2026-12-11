// Screenshots of / and /practice at phone and tablet sizes (headless Chrome).
// Usage: node tools/screens.mjs <base-url> <out-dir>
import puppeteer from 'puppeteer-core';

const [base = 'http://localhost:8787', out = '.'] = process.argv.slice(2);
const viewports = {
  phone: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  tablet: { width: 1024, height: 768, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
for (const [name, vp] of Object.entries(viewports)) {
  const page = await browser.newPage();
  await page.setViewport(vp);
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/`, { waitUntil: 'networkidle0' });
  await page.screenshot({ path: `${out}/home-${name}.png` });
  await page.goto(`${base}/practice`, { waitUntil: 'networkidle0' });
  // answer question 1 and move to 2
  const choices = await page.$$('[role="radio"]');
  if (choices[2]) await choices[2].click();
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: `${out}/practice-${name}.png` });
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].map((f) => `${f.family} ${f.weight} ${f.status}`);
  });
  console.log(name, { fonts, errors });
  await page.close();
}
await browser.close();
