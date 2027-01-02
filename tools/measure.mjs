// Cold-load measurements in headless Chromium with DevTools throttling presets.
// Records requests + transferred bytes (by type), FCP, LCP and the app's `bee:hydrated` mark
// (first effect after React hydration = taps work = our TTI).
// Usage: node tools/measure.mjs <url> [runs=3] [out.json]
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const [url = 'http://localhost:8787/', runsArg = '3', outFile] = process.argv.slice(2);
const runs = Number(runsArg);
const MOTO_G_POWER = {
  userAgent:
    'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36',
  viewport: { width: 412, height: 823 },
  deviceScaleFactor: 1.75,
  isMobile: true,
  hasTouch: true,
};
// Matches Chrome DevTools / Puppeteer PredefinedNetworkConditions bytes-per-second presets.
const NETWORK_PRESETS = {
  'Slow 4G': {
    download: ((1.6 * 1000 * 1000) / 8) * 0.9,
    upload: ((750 * 1000) / 8) * 0.9,
    latency: 150 * 3.75,
  },
  'Fast 4G': {
    download: ((9 * 1000 * 1000) / 8) * 0.9,
    upload: ((1.5 * 1000 * 1000) / 8) * 0.9,
    latency: 60 * 2.75,
  },
};
const profiles = [
  { name: 'low-end Android (Slow 4G, 6x CPU)', net: NETWORK_PRESETS['Slow 4G'], cpu: 6 },
  { name: 'mid-range Android (Fast 4G, 4x CPU)', net: NETWORK_PRESETS['Fast 4G'], cpu: 4 },
];

const executablePath = process.env.PW_CHROMIUM || process.env.CHROME || undefined;
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  headless: true,
});
const results = [];
try {
  for (const profile of profiles) {
    for (let i = 0; i < runs; i++) {
      const context = await browser.newContext(MOTO_G_POWER); // fresh cache + cookies
      try {
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
        await cdp.send('Network.emulateNetworkConditions', {
          offline: false,
          latency: profile.net.latency,
          downloadThroughput: profile.net.download,
          uploadThroughput: profile.net.upload,
        });
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
        const reqs = new Map();
        cdp.on('Network.responseReceived', (e) =>
          reqs.set(e.requestId, { url: e.response.url, type: e.type, status: e.response.status, bytes: 0 }),
        );
        cdp.on('Network.loadingFinished', (e) => {
          const r = reqs.get(e.requestId);
          if (r) r.bytes = e.encodedDataLength;
        });
        await page.addInitScript(() => {
          window.__lcp = 0;
          new PerformanceObserver((l) => {
            for (const e of l.getEntries()) window.__lcp = e.startTime;
          }).observe({ type: 'largest-contentful-paint', buffered: true });
          window.__longTasks = [];
          new PerformanceObserver((l) => {
            for (const e of l.getEntries()) window.__longTasks.push([e.startTime, e.duration]);
          }).observe({ type: 'longtask', buffered: true });
        });
        await page.goto(url, { waitUntil: 'networkidle', timeout: 120000 });
        await page.waitForFunction(() => performance.getEntriesByName('bee:hydrated').length > 0, { timeout: 120000 });
        const m = await page.evaluate(() => {
          const nav = performance.getEntriesByType('navigation')[0];
          const fcp = performance.getEntriesByName('first-contentful-paint')[0];
          const mark = (n) => performance.getEntriesByName(n)[0]?.startTime ?? null;
          const tbt = window.__longTasks.reduce((s, [, d]) => s + Math.max(0, d - 50), 0);
          return {
            ttfb: nav.responseStart,
            fcp: fcp?.startTime ?? null,
            lcp: window.__lcp,
            domContentLoaded: nav.domContentLoadedEventEnd,
            load: nav.loadEventEnd,
            hydrated: mark('bee:hydrated'),
            liffReady: mark('bee:liff-ready'),
            tbt,
          };
        });
        const list = [...reqs.values()];
        const by = (pred) => list.filter(pred).reduce((s, r) => s + r.bytes, 0);
        results.push({
          profile: profile.name,
          run: i + 1,
          ...Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v == null ? null : Math.round(v)])),
          requests: list.length,
          jsBytes: by((r) => r.type === 'Script'),
          cssBytes: by((r) => r.type === 'Stylesheet'),
          fontBytes: by((r) => r.type === 'Font'),
          docBytes: by((r) => r.type === 'Document'),
          totalBytes: by(() => true),
          redirects: list.filter((r) => r.status >= 300 && r.status < 400).length,
          requestList: list.map((r) => `${r.status} ${r.type} ${r.bytes} ${r.url.replace(/^https?:\/\/[^/]+/, '')}`),
        });
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}

const median = (xs) => {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
for (const p of profiles) {
  const rs = results.filter((r) => r.profile === p.name);
  const keys = ['ttfb', 'fcp', 'lcp', 'hydrated', 'load', 'tbt', 'requests', 'jsBytes', 'totalBytes', 'redirects'];
  console.log(`\n${p.name} — median of ${rs.length}`);
  for (const k of keys) console.log(`  ${k.padEnd(10)} ${median(rs.map((r) => r[k]))}`);
}
if (results.length > 0) {
  console.log('\nrequests (run 1):\n  ' + results[0].requestList.join('\n  '));
}
if (outFile) writeFileSync(outFile, JSON.stringify({ url, date: new Date().toISOString(), results }, null, 2));
