import { defineConfig } from '@playwright/test';

/**
 * Smoke test of the main flow, on a phone (360x800) and a tablet (820x1180).
 *
 *   BASE_URL=https://beeready-dev.myinternal.workers.dev bunx playwright test   # live dev
 *   bunx playwright test                                                          # local: cf dev on :8787
 *
 * For a local run, build the app (bun run build) and start the Worker (bun run worker:dev) first.
 * Uses the installed Google Chrome (channel "chrome"), so no browser download is needed.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:8787',
    channel: 'chrome',
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'phone-360', use: { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    { name: 'tablet-820', use: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
  ],
});
