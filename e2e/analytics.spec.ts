import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

import { ANALYTICS_EVENTS, type AnalyticsEventName, type KeyedPack } from '@beeready/shared';
import { type Page, type Request, expect, test } from '@playwright/test';

import { WEB_ANALYTICS_TOKEN_BY_HOST } from '../apps/app/src/lib/config';

/**
 * Analytics and PDPA consent:
 * - before a choice and after "เฉพาะที่จำเป็น" the browser sends nothing to PostHog and never even
 *   downloads posthog-js;
 * - after "ยอมรับทั้งหมด" the product events reach PostHog, identified with the server's analytics
 *   ID, with no personal data and no answer content;
 * - withdrawing consent in ฉัน → ความเป็นส่วนตัว stops it;
 * - the Cloudflare beacon is added only on a host with a site token (none on localhost);
 * - the banner sits under the onboarding button and above the tab bar, and is hidden before first
 *   paint once a choice is stored;
 * - /privacy and /terms render at both sizes.
 *
 * These tests set /api/features' PostHog themselves, whatever the Worker is configured with (the
 * post-deploy smoke runs them against dev): a made-up project on a host that only exists inside the
 * test (every request to it is answered here and recorded), or none.
 */

const id = (page: Page, testId: string) => page.getByTestId(testId);

// posthog-js drops events from browsers that look like bots (a HeadlessChrome user agent or brand,
// navigator.webdriver). Production keeps that filter; the test browser looks like an ordinary phone.
test.use({
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
});
test.beforeEach(async ({ context }) => {
  // A test never reports to Cloudflare Web Analytics, even where the beacon belongs (including second tabs).
  await context.route(/cloudflareinsights\.com/, (route) => route.abort());
  // On the context, so a second tab looks the same.
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true });
    Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => undefined, configurable: true });
  });
});

const FAKE_HOST = 'https://ph.beeready.test';
const FAKE_KEY = 'phc_e2eOnlyKey0123456789abcdef';
/** A string only posthog-js contains (its opt-out storage key prefix). */
const POSTHOG_MARKER = '__ph_opt_in_out_';

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${test.info().project.name}-${name}.png`, fullPage: false });
}

async function flushFrames(page: Page) {
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

interface Captured {
  event: string;
  properties: Record<string, unknown>;
  [k: string]: unknown;
}

/** Everything the page sends to PostHog (decoded), and every script it loads. */
interface Recorder {
  posthogRequests: string[];
  events: Captured[];
  bodies: string[];
  scripts: Set<string>;
  beacon: string[];
}

function decodeBatch(req: Request): string | null {
  const buf = req.postDataBuffer();
  if (!buf || buf.length === 0) return null;
  const url = new URL(req.url());
  const compression = url.searchParams.get('compression');
  if (compression === 'gzip-js' || (buf[0] === 0x1f && buf[1] === 0x8b)) return gunzipSync(buf).toString('utf8');
  const text = buf.toString('utf8');
  if (compression === 'base64' || text.startsWith('data=')) {
    const data = new URLSearchParams(text).get('data') ?? '';
    return Buffer.from(data, 'base64').toString('utf8');
  }
  return text;
}

/**
 * `posthog`: /api/features answers with the fake project, or with no PostHog at all. `google`: it
 * also says Google sign-in is on (the sign-in itself is faked by the test).
 */
async function record(page: Page, opts: { posthog: boolean; google?: boolean }): Promise<Recorder> {
  const rec: Recorder = { posthogRequests: [], events: [], bodies: [], scripts: new Set(), beacon: [] };
  page.on('request', (req) => {
    const url = req.url();
    if (req.resourceType() === 'script' && url.includes('/_expo/static/js/')) rec.scripts.add(url);
    const host = new URL(url).hostname;
    if (host === 'cloudflareinsights.com' || host.endsWith('.cloudflareinsights.com')) rec.beacon.push(url);
  });
  await page.route('**/api/features', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    const posthog = opts.posthog ? { key: FAKE_KEY, host: FAKE_HOST } : null;
    await route.fulfill({ response: res, json: { ...body, posthog, ...(opts.google ? { google: true } : {}) } });
  });
  // The fake PostHog: answers like an empty project (no flags, no replay) and records every request.
  await page.route(`${FAKE_HOST}/**`, async (route) => {
    const req = route.request();
    rec.posthogRequests.push(`${req.method()} ${req.url()}`);
    const text = req.method() === 'POST' ? decodeBatch(req) : null;
    if (text) {
      rec.bodies.push(text);
      try {
        const parsed = JSON.parse(text) as unknown;
        const list = Array.isArray(parsed) ? parsed : ((parsed as { batch?: unknown[] }).batch ?? [parsed]);
        for (const e of list as Captured[]) if (e && typeof e.event === 'string') rec.events.push(e);
      } catch {
        // not an event batch
      }
    }
    if (req.url().endsWith('.js')) await route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
    else await route.fulfill({ status: 200, json: { status: 1, featureFlags: {}, sessionRecording: false } });
  });
  // Nothing may reach the real PostHog either.
  await page.route(/posthog\.com/, async (route) => {
    rec.posthogRequests.push(`${route.request().method()} ${route.request().url()}`);
    await route.abort();
  });
  return rec;
}

/** Whether any script the page loaded is posthog-js. */
async function loadedPosthog(page: Page, rec: Recorder): Promise<boolean> {
  for (const src of rec.scripts) {
    if ((await (await page.request.get(src)).text()).includes(POSTHOG_MARKER)) return true;
  }
  return false;
}

function examDateIn(days: number): string {
  const d = new Date(Date.now() + 7 * 3600_000 + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** Onboarding from the intro to home (consent is chosen by the caller, or not at all). */
async function onboard(page: Page, beforeFirstStep?: () => Promise<void>) {
  await page.goto('/?app=gp');
  await onboardHere(page, beforeFirstStep);
}

/** The same, from the welcome screen already on screen. */
async function onboardHere(page: Page, beforeFirstStep?: () => Promise<void>) {
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(id(page, 'onboarding-step-intro')).toBeVisible();
  if (beforeFirstStep) await beforeFirstStep();
  await id(page, 'onboarding-next').click();
  await id(page, 'exam-option-ocsc-a-bachelor').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'date-input').fill(examDateIn(90));
  await id(page, 'onboarding-next').click();
  await id(page, 'start-scratch').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'goal-20').click();
  await id(page, 'onboarding-next').click();
  await expect(page).toHaveURL(/\/$/);
}

/**
 * Holds back the posthog-js chunk until `release()`; `requested` resolves once the page asked for
 * it. (Routing disables the HTTP cache, so a reload asks again.)
 */
async function holdPosthogChunk(page: Page) {
  let release!: () => void;
  let requested!: () => void;
  const released = new Promise<void>((r) => (release = r));
  const asked = new Promise<void>((r) => (requested = r));
  await page.route('**/_expo/static/js/**', async (route) => {
    const res = await route.fetch();
    const body = await res.text();
    if (body.includes(POSTHOG_MARKER)) {
      requested();
      await released;
    }
    await route.fulfill({ response: res, body });
  });
  return { release, requested: asked };
}

/** Waits until the session's analytics ID exists and differs from `previous` (a new account). */
async function replacementId(page: Page, previous: string): Promise<string> {
  let next = '';
  await expect
    .poll(async () => {
      const res = await page.request.get('/api/analytics/id');
      if (!res.ok()) return false;
      const body = (await res.json()) as { id?: unknown };
      if (typeof body.id !== 'string' || !body.id || body.id === previous) return false;
      next = body.id;
      return true;
    })
    .toBe(true);
  return next;
}

/** The account's analytics ID, from the app's own API (with the page's session). */
async function analyticsIdOf(page: Page): Promise<string> {
  return ((await (await page.request.get('/api/analytics/id')).json()) as { id: string }).id;
}

/** The account the app's store holds (persisted, shared by the tabs), or null. */
async function storedUserId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    try {
      return (JSON.parse(localStorage.getItem('bee.store.v1') ?? 'null') as { user?: { id?: string } } | null)?.user?.id ?? null;
    } catch {
      return null;
    }
  });
}

/** Plays the first unit's lesson to its summary; reports the first question on the way. */
async function playLesson(page: Page, reportNote?: string) {
  await id(page, 'unit-start').first().click();
  await expect(page).toHaveURL(/\/lesson\?unit=/);
  if (reportNote !== undefined) {
    await id(page, 'flag-button').click();
    await id(page, 'report-reason-unclear').click();
    await page.getByPlaceholder('รายละเอียดเพิ่มเติม (ไม่บังคับ)').fill(reportNote);
    await id(page, 'report-send').click();
    await id(page, 'report-close').click();
  }
  await finishLesson(page);
}

/** Answers the lesson on screen to its summary, then goes home. */
async function finishLesson(page: Page) {
  for (let i = 0; i < 20; i++) {
    if (await id(page, 'lesson-summary').isVisible()) break;
    await id(page, 'choice-0').click();
    await id(page, 'check-button').click();
    await expect(id(page, 'feedback-sheet')).toBeVisible();
    await id(page, 'continue-button').click();
  }
  await expect(id(page, 'lesson-summary')).toBeVisible();
  await id(page, 'summary-done').click();
  await expect(page).toHaveURL(/\/$/);
}

/** Starts the first mock exam, answers two questions and submits it. */
async function takeMock(page: Page) {
  await id(page, 'tab-practice').click();
  await id(page, 'mock-start-mock-1').click();
  await id(page, 'exam-start').click();
  await id(page, 'choice-1').click();
  await id(page, 'exam-next').click();
  await id(page, 'choice-2').click();
  await id(page, 'exam-submit').click();
  await id(page, 'submit-confirm').click();
  await expect(id(page, 'results-score')).toContainText(/\d+\s*\/\s*30/);
}

test.describe('consent', () => {
  test('no PostHog before a choice, nor after "เฉพาะที่จำเป็น"', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const rec = await record(page, { posthog: true });

    // First visit: the banner sits under the onboarding button, which stays usable.
    await page.goto('/?app=gp');
    await expect(page).toHaveURL(/\/welcome$/);
    await expect(id(page, 'consent-banner')).toBeVisible();
    const next = await id(page, 'onboarding-next').boundingBox();
    const banner = await id(page, 'consent-banner').boundingBox();
    expect(next && banner && next.y + next.height <= banner.y + 1).toBe(true);
    expect(banner!.y + banner!.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
    await shot(page, 'consent-01-welcome-banner');

    // Onboarding and a lesson without choosing: nothing is sent.
    await onboard(page);
    await expect(id(page, 'consent-banner')).toBeVisible();
    // On the tabs it sits right above the tab bar.
    const tabs = await id(page, 'tab-learn').boundingBox();
    const above = await id(page, 'consent-banner').boundingBox();
    expect(above && tabs && above.y + above.height <= tabs.y + 1).toBe(true);
    await expect(id(page, 'unit-start').first()).toBeVisible();
    await shot(page, 'consent-02-home-banner');
    await playLesson(page);

    // "เฉพาะที่จำเป็น": the banner goes, and still nothing is sent.
    await id(page, 'consent-essential').click();
    await expect(id(page, 'consent-banner')).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('bee.consent.v1') ?? 'null'))).toMatchObject({
      v: 1,
      choice: 'essential',
    });
    await playLesson(page);
    await id(page, 'tab-ranking').click();
    await expect(id(page, 'ranking')).toBeVisible();
    await page.reload();
    await expect(id(page, 'ranking')).toBeVisible();
    await expect(id(page, 'consent-banner')).toHaveCount(0);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await flushFrames(page);

    expect(rec.posthogRequests).toEqual([]);
    expect(await loadedPosthog(page, rec)).toBe(false);
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('ph_')))).toEqual([]);
    expect((await page.context().cookies()).map((c) => c.name).filter((n) => n.startsWith('ph_'))).toEqual([]);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('a lesson begun before the account is known is still counted when finished', async ({ page }) => {
    const rec = await record(page, { posthog: true });
    // A slow connection: hold /api/me until the lesson has started.
    let holdMe = true;
    let releaseMe!: () => void;
    const meGate = new Promise<void>((r) => (releaseMe = r));
    await page.route('**/api/me', async (route) => {
      if (holdMe) await meGate;
      await route.continue();
    });
    try {
      await onboard(page, () => id(page, 'consent-accept').click());
      await id(page, 'unit-start').first().click();
      await expect(page).toHaveURL(/\/lesson\?unit=/);
      await flushFrames(page);
    } finally {
      holdMe = false;
      releaseMe();
    }
    await finishLesson(page);
    await expect.poll(() => rec.events.some((e) => e.event === 'lesson_done'), { timeout: 20_000 }).toBe(true);
  });

  test('after "ยอมรับทั้งหมด" the events reach PostHog with the server ID and no personal data', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const rec = await record(page, { posthog: true });
    const note = 'ติดต่อ learner@example.com ชื่อ สมชาย ใจดี';
    // Share falls back to copying the link (no native share sheet in the test browser).
    await page.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }));

    await onboard(page, async () => {
      expect(rec.posthogRequests).toEqual([]);
      await id(page, 'consent-accept').click();
      await expect(id(page, 'consent-banner')).toHaveCount(0);
    });
    await playLesson(page, note);
    await takeMock(page);
    await id(page, 'share-button').click();
    await id(page, 'results-home').click();
    await id(page, 'tab-ranking').click();
    await expect(id(page, 'ranking')).toBeVisible();

    const expected = [
      'onboarding_step',
      'onboarding_done',
      'lesson_start',
      'report_question',
      'lesson_done',
      'mock_start',
      'mock_submit',
      'results_share',
      'ranking_view',
    ];
    await expect
      .poll(() => expected.filter((e) => !rec.events.some((x) => x.event === e)), { timeout: 20_000 })
      .toEqual([]);
    expect(await loadedPosthog(page, rec)).toBe(true);

    // Identified from the first event with the server's pseudonymous ID, never the user ID.
    const me = (await (await page.request.get('/api/me')).json()) as { user: { id: string; name: string } };
    const analyticsId = ((await (await page.request.get('/api/analytics/id')).json()) as { id: string }).id;
    expect(analyticsId).toMatch(/^[0-9a-f]{32}$/);
    const ours = rec.events.filter((e) => expected.includes(e.event));
    // Every event, PostHog's own ($pageview, $set…) included.
    for (const e of rec.events) expect(e.properties.distinct_id, e.event).toBe(analyticsId);

    // The documented properties.
    const steps = ours.filter((e) => e.event === 'onboarding_step').map((e) => e.properties.step);
    expect(steps).toEqual(expect.arrayContaining(['exam', 'date', 'start', 'goal']));
    expect(ours.find((e) => e.event === 'onboarding_done')!.properties).toMatchObject({
      exam: 'ocsc-a-bachelor',
      start_mode: 'scratch',
      daily_goal: 20,
      has_exam_date: true,
    });
    const lessonDone = ours.find((e) => e.event === 'lesson_done')!.properties;
    expect(lessonDone).toMatchObject({ kind: 'lesson', unit: expect.stringMatching(/^[a-z]+-u\d+$/) });
    expect(lessonDone.score).toEqual(expect.any(Number));
    const mockSubmit = ours.find((e) => e.event === 'mock_submit')!.properties;
    expect(mockSubmit).toMatchObject({ mock: 'mock-1', answered: 2, total: 30, passed: false });
    expect(mockSubmit.score).toEqual(expect.any(Number));
    expect(ours.find((e) => e.event === 'report_question')!.properties).toMatchObject({ reason: 'unclear', question: expect.any(String) });
    expect(ours.find((e) => e.event === 'results_share')!.properties).toMatchObject({ kind: 'mock' });

    // No personal data and no answer content anywhere in what was sent.
    const root = path.join(__dirname, '..');
    const texts = ['analytic.v2.json', 'mock-1.v2.json']
      .flatMap((f) => (JSON.parse(readFileSync(path.join(root, 'content/packs/ocsc-a', f), 'utf8')) as KeyedPack).questions)
      .flatMap((q) => [q.prompt, q.explanation, ...q.choices])
      .filter((t) => t.length >= 12);
    const sent = rec.bodies.join('\n');
    for (const bad of [me.user.id, me.user.name, 'guest.beeready.invalid', 'learner@example.com', 'สมชาย', note]) {
      expect(sent.includes(bad) || sent.includes(JSON.stringify(bad).slice(1, -1)), bad).toBe(false);
    }
    expect(sent).not.toMatch(/"(answerIndex|explanation|choice|prompt|email|name|note)"\s*:/);
    expect(texts.filter((t) => sent.includes(t) || sent.includes(JSON.stringify(t).slice(1, -1)))).toEqual([]);
    // Our events carry only their declared properties (PostHog's own are $-prefixed).
    for (const e of ours) {
      const own = Object.keys(e.properties).filter((k) => !k.startsWith('$') && k !== 'token' && k !== 'distinct_id');
      const declared = Object.keys(ANALYTICS_EVENTS[e.event as AnalyticsEventName]);
      expect(own.filter((k) => !declared.includes(k)), e.event).toEqual([]);
      for (const k of own) expect(typeof e.properties[k], `${e.event}.${k}`).toMatch(/^(string|number|boolean)$/);
    }
    // No cookies: PostHog keeps its state in localStorage.
    expect((await page.context().cookies()).map((c) => c.name).filter((n) => n.startsWith('ph_'))).toEqual([]);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('withdrawing consent in ฉัน → ความเป็นส่วนตัว stops PostHog', async ({ page }) => {
    await page.clock.install();
    const rec = await record(page, { posthog: true });
    await onboard(page, () => id(page, 'consent-accept').click());
    await id(page, 'tab-ranking').click();
    await expect.poll(() => rec.events.some((e) => e.event === 'ranking_view'), { timeout: 20_000 }).toBe(true);

    await id(page, 'tab-me').click();
    await expect(id(page, 'privacy-settings')).toBeVisible();
    await expect(id(page, 'privacy-choice-all')).toHaveAttribute('aria-checked', 'true');
    await id(page, 'privacy-settings').scrollIntoViewIfNeeded();
    await shot(page, 'consent-03-me-privacy');
    await id(page, 'privacy-choice-essential').click();
    await expect(id(page, 'privacy-choice-essential')).toHaveAttribute('aria-checked', 'true');
    const withdrawnAt = await page.evaluate(() => Date.now());
    // PostHog's identity on this device is gone (only its opt-out flag stays).
    await expect
      .poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('ph_'))))
      .toEqual([]);
    // A batch of events from before the withdrawal may still be on its way: flush pending timers.
    await page.clock.fastForward(3500);
    await flushFrames(page);
    const sentBefore = rec.posthogRequests.length;

    await id(page, 'tab-ranking').click();
    await expect(id(page, 'ranking')).toBeVisible();
    await id(page, 'tab-learn').click();
    await playLesson(page);
    await page.clock.fastForward(4000);
    await flushFrames(page);
    expect(rec.posthogRequests.slice(sentBefore)).toEqual([]);
    // Nothing that happened after the withdrawal was ever sent.
    for (const e of rec.events) {
      const at = Date.parse(String(e.timestamp ?? e.properties.$time ?? ''));
      if (Number.isFinite(at)) expect(at, e.event).toBeLessThan(withdrawnAt + 500);
    }
    expect(rec.events.filter((e) => e.event === 'lesson_start' || e.event === 'lesson_done')).toEqual([]);

    // After a reload PostHog does not load at all.
    const fresh = await record(page, { posthog: true });
    await page.goto('/?app=gp'); // "/" is the landing page now; the ก.พ. app's home is /?app=gp
    await expect(id(page, 'tab-learn')).toBeVisible();
    await page.clock.fastForward(1500);
    await flushFrames(page);
    expect(fresh.posthogRequests).toEqual([]);
    expect(await loadedPosthog(page, fresh)).toBe(false);
  });

  test('without a PostHog key nothing loads even after "ยอมรับทั้งหมด"', async ({ page }) => {
    const rec = await record(page, { posthog: false });
    await onboard(page, () => id(page, 'consent-accept').click());
    await playLesson(page);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await flushFrames(page);
    expect(rec.posthogRequests).toEqual([]);
    expect(await loadedPosthog(page, rec)).toBe(false);
  });

  test('a returning learner who accepted is counted on a reload straight into อันดับ', async ({ page }) => {
    const rec = await record(page, { posthog: true });
    await onboard(page, () => id(page, 'consent-accept').click());
    await expect.poll(() => rec.events.some((e) => e.event === 'onboarding_done'), { timeout: 20_000 }).toBe(true);
    rec.events.length = 0;
    // The screen's effect runs before the root layout has read the consent: the event still counts.
    await page.goto('/ranking');
    await expect(id(page, 'ranking')).toBeVisible();
    await expect.poll(() => rec.events.filter((e) => e.event === 'ranking_view').length, { timeout: 20_000 }).toBe(1);
  });

  test('withdrawing consent in another tab stops this one too', async ({ page }) => {
    await page.clock.install();
    const rec = await record(page, { posthog: true });
    await onboard(page, () => id(page, 'consent-accept').click());
    await id(page, 'tab-ranking').click();
    await expect.poll(() => rec.events.some((e) => e.event === 'ranking_view'), { timeout: 20_000 }).toBe(true);

    const other = await page.context().newPage();
    await record(other, { posthog: true });
    await other.goto('/me');
    await id(other, 'privacy-choice-essential').click();
    await expect(id(other, 'privacy-choice-essential')).toHaveAttribute('aria-checked', 'true');
    const withdrawnAt = await page.evaluate(() => Date.now());
    await other.close();

    // The first tab learns it from the storage event: its ฉัน shows the new choice.
    await id(page, 'tab-me').click();
    await expect(id(page, 'privacy-choice-essential')).toHaveAttribute('aria-checked', 'true');
    await page.clock.fastForward(3500);
    await flushFrames(page);
    const sentBefore = rec.posthogRequests.length;
    await id(page, 'tab-learn').click();
    await playLesson(page);
    await page.clock.fastForward(4000);
    await flushFrames(page);
    expect(rec.posthogRequests.slice(sentBefore)).toEqual([]);
    expect(rec.events.filter((e) => e.event === 'lesson_start' || e.event === 'lesson_done')).toEqual([]);
    for (const e of rec.events) {
      const at = Date.parse(String(e.timestamp ?? e.properties.$time ?? ''));
      if (Number.isFinite(at)) expect(at, e.event).toBeLessThan(withdrawnAt + 500);
    }
  });

  test('withdrawing while posthog-js is still downloading never starts it (even opted in before)', async ({ page }) => {
    await page.clock.install();
    // An earlier visit: accepted (PostHog running), then withdrew, which leaves PostHog's opt-out
    // flag on the device.
    const first = await record(page, { posthog: true });
    await onboard(page, () => id(page, 'consent-accept').click());
    await expect.poll(() => first.events.some((e) => e.event === 'onboarding_done'), { timeout: 20_000 }).toBe(true);
    await id(page, 'tab-me').click();
    await id(page, 'privacy-choice-essential').click();
    await expect(id(page, 'privacy-choice-essential')).toHaveAttribute('aria-checked', 'true');
    await expect
      .poll(() => page.evaluate((m) => Object.keys(localStorage).filter((k) => k.startsWith(m)).length, POSTHOG_MARKER))
      .toBeGreaterThan(0);

    // This visit: accept again, then withdraw while the SDK is on its way.
    const rec = await record(page, { posthog: true });
    const chunk = await holdPosthogChunk(page);
    await page.reload();
    await expect(id(page, 'privacy-settings')).toBeVisible();
    await id(page, 'privacy-choice-all').click();
    await chunk.requested;
    await id(page, 'privacy-choice-essential').click();
    await expect(id(page, 'privacy-choice-essential')).toHaveAttribute('aria-checked', 'true');
    chunk.release();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await flushFrames(page);
    await id(page, 'tab-learn').click();
    await playLesson(page);
    await page.clock.fastForward(3000);
    await flushFrames(page);
    expect(rec.posthogRequests).toEqual([]);
  });

  test('a tab that could not save its own choice still follows a withdrawal from another tab', async ({ page }) => {
    await page.clock.install();
    // This tab's storage refuses the consent record (e.g. full): its "ยอมรับทั้งหมด" holds in memory.
    await page.addInitScript((key) => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (k === key) throw new DOMException('full', 'QuotaExceededError');
        return setItem.call(this, k, v);
      };
    }, 'bee.consent.v1');
    const rec = await record(page, { posthog: true });
    await onboard(page, () => id(page, 'consent-accept').click());
    await id(page, 'tab-ranking').click();
    await expect.poll(() => rec.events.some((e) => e.event === 'ranking_view'), { timeout: 20_000 }).toBe(true);

    const other = await page.context().newPage();
    await record(other, { posthog: true });
    await other.goto('/me');
    await id(other, 'privacy-choice-essential').click();
    await expect(id(other, 'privacy-choice-essential')).toHaveAttribute('aria-checked', 'true');
    await other.close();

    await id(page, 'tab-me').click();
    await expect(id(page, 'privacy-choice-essential')).toHaveAttribute('aria-checked', 'true');
    await page.clock.fastForward(3500);
    await flushFrames(page);
    const sentBefore = rec.posthogRequests.length;
    await id(page, 'tab-learn').click();
    await playLesson(page);
    await page.clock.fastForward(3000);
    await flushFrames(page);
    expect(rec.posthogRequests.slice(sentBefore)).toEqual([]);
  });

  test('a withdrawal that cannot be saved still leaves no stored grant behind', async ({ page }) => {
    const rec = await record(page, { posthog: true });
    await onboard(page, () => id(page, 'consent-accept').click());
    await expect.poll(() => rec.events.some((e) => e.event === 'onboarding_done'), { timeout: 20_000 }).toBe(true);

    // From now on this device cannot save the consent record (e.g. storage full).
    await page.evaluate((key) => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (k === key) throw new DOMException('full', 'QuotaExceededError');
        return setItem.call(this, k, v);
      };
    }, 'bee.consent.v1');
    await id(page, 'tab-me').click();
    await id(page, 'privacy-choice-essential').click();
    await expect(id(page, 'privacy-choice-essential')).toHaveAttribute('aria-checked', 'true');
    // The learner is told, and the older "all" is gone from the device.
    await expect(id(page, 'privacy-not-saved')).toContainText('จะถามอีกครั้ง');
    expect(await page.evaluate(() => localStorage.getItem('bee.consent.v1'))).toBeNull();

    // So a reload asks again, and PostHog stays off.
    const fresh = await record(page, { posthog: true });
    await page.reload();
    await expect(id(page, 'consent-banner')).toBeVisible();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await flushFrames(page);
    expect(fresh.posthogRequests).toEqual([]);
    expect(await loadedPosthog(page, fresh)).toBe(false);
  });

  test('when the older choice cannot be removed either, ฉัน says it may come back', async ({ page }) => {
    await record(page, { posthog: true });
    await onboard(page, () => id(page, 'consent-accept').click());
    await page.evaluate((key) => {
      const { setItem, removeItem } = Storage.prototype;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (k === key) throw new DOMException('denied', 'SecurityError');
        return setItem.call(this, k, v);
      };
      Storage.prototype.removeItem = function (k: string) {
        if (k === key) throw new DOMException('denied', 'SecurityError');
        return removeItem.call(this, k);
      };
    }, 'bee.consent.v1');
    await id(page, 'tab-me').click();
    await id(page, 'privacy-choice-essential').click();
    await expect(id(page, 'privacy-not-saved')).toContainText('การเลือกเดิมอาจกลับมา');
  });

  test('a reset whose response is lost still makes the tab fetch its analytics ID again', async ({ page }) => {
    const rec = await record(page, { posthog: true });
    let idRequests = 0;
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/analytics/id') idRequests += 1;
    });
    await onboard(page, () => id(page, 'consent-accept').click());
    await expect.poll(() => rec.events.some((e) => e.event === 'onboarding_done'), { timeout: 20_000 }).toBe(true);
    const before = idRequests;
    // The server erases the account, but its answer never arrives.
    let resetStatus = 0;
    await page.route('**/api/progress/reset', async (route) => {
      resetStatus = (await route.fetch()).status();
      await route.abort('failed');
    });
    await id(page, 'tab-me').click();
    await id(page, 'reset-progress').click();
    await id(page, 'reset-confirm').click();
    await expect.poll(() => idRequests, { timeout: 10_000 }).toBeGreaterThan(before);
    // The reset did happen on the server (a refused one would prove nothing about a lost answer).
    expect(resetStatus).toBe(200);
    expect(((await (await page.request.get('/api/progress')).json()) as { profile: unknown }).profile).toBeNull();
  });

  test('a set scored after a session change is never counted for the next account', async ({ page }) => {
    await page.clock.install();
    const rec = await record(page, { posthog: true });
    await onboard(page, () => id(page, 'consent-accept').click());
    await expect.poll(() => rec.events.some((e) => e.event === 'onboarding_done'), { timeout: 20_000 }).toBe(true);
    const first = await analyticsIdOf(page);

    // Hold Learner A's in-flight /api/attempts response until after guest B takes over.
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let asked!: () => void;
    const held = new Promise<void>((r) => (asked = r));
    let hold = true;
    await page.route('**/api/attempts', async (route) => {
      if (route.request().method() === 'POST' && hold) {
        hold = false;
        const res = await route.fetch();
        expect(res.ok()).toBe(true);
        asked();
        await released;
        await route.fulfill({ response: res });
        return;
      }
      await route.continue();
    });
    await id(page, 'tab-practice').click();
    await id(page, 'mock-start-mock-1').click();
    await id(page, 'exam-start').click();
    await id(page, 'choice-1').click();
    await id(page, 'exam-next').click();
    await id(page, 'choice-2').click();
    await id(page, 'exam-submit').click();
    await id(page, 'submit-confirm').click();
    await held;
    await expect(id(page, 'results-offline').or(id(page, 'results-scoring'))).toBeVisible();
    await id(page, 'results-home').click();

    // The session is lost while A's /api/attempts is still in flight; sign in a new guest, B,
    // on the context so B's cookie is already active when A's held response arrives.
    await page.context().clearCookies();
    const anonStatus = await page.evaluate(() =>
      fetch('/api/auth/sign-in/anonymous', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }).then((r) => r.status),
    );
    expect(anonStatus).toBe(200);
    const second = await replacementId(page, first);

    // Now release A's held /api/attempts response while B's session is live, then sync into B.
    release();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await id(page, 'tab-ranking').click();
    await expect.poll(() => rec.events.some((e) => e.distinct_id === second || e.properties.distinct_id === second), { timeout: 20_000 }).toBe(true);
    await page.clock.fastForward(3000);
    await flushFrames(page);
    expect(rec.events.filter((e) => e.event === 'mock_submit' && e.properties.distinct_id !== first).map((e) => e.properties.distinct_id)).toEqual([]);
    for (const e of rec.events) expect([first, second], e.event).toContain(e.properties.distinct_id);
  });

  test('a mock exam is resumed and counted only for the account that started it', async ({ page }) => {
    const rec = await record(page, { posthog: true });
    await onboard(page, () => id(page, 'consent-accept').click());
    await expect.poll(() => rec.events.some((e) => e.event === 'onboarding_done'), { timeout: 20_000 }).toBe(true);
    const first = await analyticsIdOf(page);
    const sessionA = await page.context().cookies();

    // Learner A starts the mock exam...
    await id(page, 'tab-practice').click();
    await id(page, 'mock-start-mock-1').click();
    await id(page, 'exam-start').click();
    await id(page, 'choice-1').click();
    // ...learner B, on the same device without A's session, does not get it...
    await page.context().clearCookies();
    await page.reload();
    const second = await replacementId(page, first);
    await expect.poll(() => rec.events.some((e) => e.properties.distinct_id === second), { timeout: 20_000 }).toBe(true);
    await expect(id(page, 'exam-intro')).toBeVisible();
    await expect(id(page, 'exam-timer')).toHaveCount(0);
    // ...and A, signed in again, carries on and submits it: counted for A, under A's ID only.
    await page.context().clearCookies();
    await page.context().addCookies(sessionA);
    const seen = rec.events.length;
    await page.reload();
    await expect.poll(() => rec.events.slice(seen).some((e) => e.properties.distinct_id === first), { timeout: 20_000 }).toBe(true);
    await id(page, 'exam-next').click();
    await id(page, 'exam-submit').click();
    await id(page, 'submit-confirm').click();
    await expect(id(page, 'results-score')).toContainText(/\d+\s*\/\s*30/);

    await id(page, 'results-home').click();
    await id(page, 'tab-ranking').click();
    await expect
      .poll(() => rec.events.slice(seen).some((e) => e.event === 'ranking_view' && e.properties.distinct_id === first), { timeout: 20_000 })
      .toBe(true);
    expect(rec.events.filter((e) => e.event === 'mock_submit').map((e) => e.properties.distinct_id)).toEqual([first]);
  });

  test('a report answered after a session change is not counted for the next account', async ({ page }) => {
    const rec = await record(page, { posthog: true });
    await onboard(page, () => id(page, 'consent-accept').click());
    await expect.poll(() => rec.events.some((e) => e.event === 'onboarding_done'), { timeout: 20_000 }).toBe(true);
    const first = await analyticsIdOf(page);
    const userA = await storedUserId(page);

    // Learner A reports a question. The server takes it, but its answer is held back...
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let taken!: () => void;
    const reached = new Promise<void>((r) => (taken = r));
    await page.route('**/api/reports', async (route) => {
      const res = await route.fetch();
      taken();
      await released;
      await route.fulfill({ response: res });
    });
    await id(page, 'unit-start').first().click();
    await expect(page).toHaveURL(/\/lesson\?unit=/);
    await id(page, 'flag-button').click();
    await id(page, 'report-reason-unclear').click();
    await id(page, 'report-send').click();
    await reached;

    // ...while the session is lost and the next sync signs in a new guest, B.
    await page.context().clearCookies();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const second = await replacementId(page, first);
    await expect.poll(async () => ((await storedUserId(page)) ?? userA) !== userA).toBe(true);
    await flushFrames(page);
    release();
    await id(page, 'report-close').click();
    await finishLesson(page);
    await id(page, 'tab-ranking').click();
    await expect
      .poll(() => rec.events.some((e) => e.event === 'ranking_view' && e.properties.distinct_id === second), { timeout: 20_000 })
      .toBe(true);
    expect(rec.events.filter((e) => e.event === 'report_question' && e.properties.distinct_id !== first)).toEqual([]);
  });

  for (const sameId of [true, false]) {
    test(`a guest's Google sign-in counts once, and their mock ${sameId ? 'counts when the account keeps their ID' : 'does not when the account has another ID'}`, async ({ page }) => {
      const context = page.context();
      const rec = await record(page, { posthog: true, google: true });
      await onboard(page, () => id(page, 'consent-accept').click());
      await expect.poll(() => rec.events.some((e) => e.event === 'onboarding_done'), { timeout: 20_000 }).toBe(true);
      const guestId = await analyticsIdOf(page);
      // The Google account's analytics ID: the guest's own for a new account, its own for one that has one.
      const googleId = sameId ? guestId : 'f'.repeat(32);
      const googleUser = { id: 'e2e-google-user', name: 'Google Learner', image: null, isAnonymous: false };

      // The guest starts the mock exam and leaves it for later.
      await id(page, 'tab-practice').click();
      await id(page, 'mock-start-mock-1').click();
      await id(page, 'exam-start').click();
      await id(page, 'choice-1').click();
      await id(page, 'exam-close').click();
      await id(page, 'leave-confirm').click();
      await expect(id(page, 'practice')).toBeVisible();

      // Another tab of the same guest is open.
      const other = await context.newPage();
      const otherRec = await record(other, { posthog: true, google: true });
      await other.goto('/?app=gp');
      await expect(id(other, 'tab-learn')).toBeVisible();
      await expect.poll(() => otherRec.events.some((e) => e.properties.distinct_id === guestId), { timeout: 20_000 }).toBe(true);

      // "Google": keep this tab parked on an external stub while the other open tab syncs first
      // (claiming google_link_done before this tab returns to /me).
      await page.route('**/google-oauth-stub', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Google</title>' }));
      await page.route('**/api/auth/sign-in/social', async (route) => {
        await context.route('**/api/me', (r) => r.fulfill({ json: { user: googleUser } }));
        await context.route('**/api/analytics/id', (r) => r.fulfill({ json: { id: googleId, userId: googleUser.id } }));
        await route.fulfill({ json: { url: '/google-oauth-stub', redirect: false } });
      });
      await id(page, 'tab-me').click();
      await id(page, 'google-signin').click();
      // The click navigates, so an evaluate can hit a destroyed context: treat that as 'not yet' and poll again.
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('bee.analytics.google-link')).catch(() => null), { timeout: 10_000 })
        .not.toBeNull();

      // The other tab adopts the Google session first, before the returning tab finishes the draft.
      await other.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect.poll(() => otherRec.events.filter((e) => e.event === 'google_link_done').length, { timeout: 20_000 }).toBe(1);
      expect(otherRec.events.find((e) => e.event === 'google_link_done')!.properties.distinct_id).toBe(googleId);
      await expect
        .poll(() => otherRec.events.some((e) => e.event === '$set' && (e.properties.$set as { account?: string } | undefined)?.account === 'google'), {
          timeout: 20_000,
        })
        .toBe(true);
      await id(other, 'tab-ranking').click();
      await expect
        .poll(() => otherRec.events.some((e) => e.event === 'ranking_view' && e.properties.distinct_id === googleId), { timeout: 20_000 })
        .toBe(true);

      // Now the returning tab comes back from Google and still resumes/submits the guest's mock exam.
      await page.goto('/me');
      await expect(id(page, 'tab-practice')).toBeVisible();
      await id(page, 'tab-practice').click();
      await id(page, 'mock-start-mock-1').click();
      await id(page, 'exam-next').click();
      await id(page, 'exam-submit').click();
      await id(page, 'submit-confirm').click();
      await expect(id(page, 'results-score')).toContainText(/\d+\s*\/\s*30/);
      await id(page, 'results-home').click();
      await id(page, 'tab-ranking').click();
      await expect
        .poll(() => rec.events.some((e) => e.event === 'ranking_view' && e.properties.distinct_id === googleId), { timeout: 20_000 })
        .toBe(true);
      expect(rec.events.filter((e) => e.event === 'mock_submit').map((e) => e.properties.distinct_id)).toEqual(sameId ? [guestId] : []);
      expect([...rec.events, ...otherRec.events].filter((e) => e.event === 'google_link_done')).toHaveLength(1);
      for (const e of [...rec.events, ...otherRec.events]) expect([guestId, googleId], e.event).toContain(e.properties.distinct_id);
    });
  }

  test('a sync answered after "ล้างความคืบหน้า" does not bring the erased profile back', async ({ page }) => {
    await onboard(page);
    await id(page, 'tab-me').click();
    await expect(id(page, 'reset-progress')).toBeVisible();
    // Wait until the onboarded profile is persisted on the server before holding the GET response.
    await expect
      .poll(async () => ((await (await page.request.get('/api/progress')).json()) as { profile: unknown }).profile, {
        timeout: 10_000,
      })
      .not.toBeNull();

    // A sync asks for the progress before the reset; its answer (the old profile) arrives after it.
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let asked!: () => void;
    const held = new Promise<void>((r) => (asked = r));
    let hold = true;
    let answered = 0;
    await page.route('**/api/progress', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      if (hold) {
        hold = false;
        expect(res.status()).toBe(200);
        expect(((await res.json()) as { profile: unknown }).profile).not.toBeNull();
        asked();
        await released;
      }
      answered += 1;
      await route.fulfill({ response: res });
    });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await held;
    await id(page, 'reset-progress').click();
    await id(page, 'reset-confirm').click();
    await expect(page).toHaveURL(/\/welcome$/);

    const profileWrites: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'PUT' && new URL(r.url()).pathname === '/api/profile') profileWrites.push(r.url());
    });
    release();
    // The held answer, then the sync the reset started.
    await expect.poll(() => answered, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await flushFrames(page);
    expect(profileWrites).toEqual([]);
    expect(((await (await page.request.get('/api/progress')).json()) as { profile: unknown }).profile).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('bee.profile.v1'))).toBeNull();
    await expect(page).toHaveURL(/\/welcome$/);
  });

  test('events from before a session change this tab only observed never go out under the next account', async ({ page }) => {
    await page.clock.install();
    const rec = await record(page, { posthog: true });
    let failIds = true;
    await page.route('**/api/analytics/id', async (route) => {
      if (failIds) await route.fulfill({ status: 503, json: { error: 'unavailable' } });
      else await route.continue();
    });
    // Learner A's events wait: their analytics ID cannot be fetched yet.
    await onboard(page, () => id(page, 'consent-accept').click());
    await playLesson(page);
    expect(rec.events).toEqual([]);

    // A sign-out this tab never heard of (the session cookie is just gone); its next sync signs in a
    // new guest, B.
    await page.context().clearCookies();
    failIds = false;
    const idFetched = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/analytics/id' && r.status() === 200);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await idFetched;
    await id(page, 'tab-ranking').click();
    await expect.poll(() => rec.events.some((e) => e.event === 'ranking_view'), { timeout: 20_000 }).toBe(true);
    await page.clock.fastForward(1500);
    await flushFrames(page);

    // B's events only, under B's ID: nothing of A's onboarding or lesson.
    const previous = ['onboarding_step', 'onboarding_done', 'lesson_start', 'lesson_done'];
    expect(rec.events.filter((e) => previous.includes(e.event)).map((e) => e.event)).toEqual([]);
    const analyticsId = await analyticsIdOf(page);
    for (const e of rec.events) expect(e.properties.distinct_id, e.event).toBe(analyticsId);
  });

  for (const change of ['turned off', 'moved to another host'] as const) {
    test(`an open page stops when PostHog is ${change}`, async ({ page }) => {
      await page.clock.install();
      const rec = await record(page, { posthog: true });
      await onboard(page, () => id(page, 'consent-accept').click());
      await expect.poll(() => rec.events.some((e) => e.event === 'onboarding_done'), { timeout: 20_000 }).toBe(true);

      // The Worker's settings change; the page sees them at its next sync (tab shown again).
      await page.route('**/api/features', async (route) => {
        const res = await route.fetch();
        const body = (await res.json()) as Record<string, unknown>;
        const posthog = change === 'turned off' ? null : { key: FAKE_KEY, host: 'https://eu.beeready.test' };
        await route.fulfill({ response: res, json: { ...body, posthog } });
      });
      await page.route('https://eu.beeready.test/**', async (route) => {
        rec.posthogRequests.push(`${route.request().method()} ${route.request().url()}`);
        await route.fulfill({ status: 200, json: {} });
      });
      const features = page.waitForResponse('**/api/features');
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await features;
      await page.clock.fastForward(3500);
      await flushFrames(page);
      const sentBefore = rec.posthogRequests.length;
      await playLesson(page);
      await page.clock.fastForward(3000);
      await flushFrames(page);
      expect(rec.posthogRequests.slice(sentBefore)).toEqual([]);
    });
  }

  test('"ล้างความคืบหน้า" in another tab makes this one fetch its analytics ID again', async ({ page }) => {
    const rec = await record(page, { posthog: true });
    let idRequests = 0;
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/analytics/id') idRequests += 1;
    });
    await onboard(page, () => id(page, 'consent-accept').click());
    await expect.poll(() => rec.events.some((e) => e.event === 'onboarding_done'), { timeout: 20_000 }).toBe(true);
    const before = idRequests;

    const other = await page.context().newPage();
    await record(other, { posthog: true });
    await other.goto('/me');
    await id(other, 'reset-progress').click();
    await id(other, 'reset-confirm').click();
    await expect(other).toHaveURL(/\/welcome$/);
    await other.close();

    // (A linked Google account gets a new ID after a reset; a guest gets the same one back.)
    await expect.poll(() => idRequests, { timeout: 10_000 }).toBeGreaterThan(before);
    const analyticsId = await analyticsIdOf(page);
    await id(page, 'tab-ranking').click();
    await expect.poll(() => rec.events.some((e) => e.event === 'ranking_view'), { timeout: 20_000 }).toBe(true);
    for (const e of rec.events) expect(e.properties.distinct_id, e.event).toBe(analyticsId);
  });

  test('a failed analytics ID request is tried again', async ({ page }) => {
    const rec = await record(page, { posthog: true });
    let calls = 0;
    await page.route('**/api/analytics/id', async (route) => {
      calls += 1;
      if (calls === 1) await route.fulfill({ status: 503, json: { error: 'unavailable' } });
      else await route.continue();
    });
    await onboard(page, () => id(page, 'consent-accept').click());
    await expect.poll(() => rec.events.some((e) => e.event === 'onboarding_done'), { timeout: 20_000 }).toBe(true);
    expect(calls).toBeGreaterThanOrEqual(2);
    const analyticsId = await analyticsIdOf(page);
    for (const e of rec.events) expect(e.properties.distinct_id, e.event).toBe(analyticsId);
  });

  test('after "ล้างความคืบหน้า" the next events go out under the account\'s ID only', async ({ page }) => {
    const rec = await record(page, { posthog: true });
    await onboard(page, () => id(page, 'consent-accept').click());
    await playLesson(page);
    const count = (event: string) => rec.events.filter((e) => e.event === event).length;
    // The first onboarding_done is in, so the next one can only come from onboarding again.
    await expect.poll(() => count('onboarding_done') === 1 && count('lesson_done') > 0, { timeout: 20_000 }).toBe(true);
    const before = await analyticsIdOf(page);

    await id(page, 'tab-me').click();
    await id(page, 'reset-progress').click();
    await id(page, 'reset-confirm').click();
    await onboardHere(page);
    await expect.poll(() => count('onboarding_done'), { timeout: 20_000 }).toBe(2);
    // The same guest keeps the same ID, and nothing went out under a random one in between.
    expect(await analyticsIdOf(page)).toBe(before);
    for (const e of rec.events) expect(e.properties.distinct_id, e.event).toBe(before);
  });

  test('a stored choice hides the banner before first paint (no flash, even before the app starts)', async ({ page }) => {
    // Block the app's scripts: what shows is the static HTML plus the inline head scripts only.
    await page.route('**/_expo/static/js/**', (route) => route.abort());
    await page.addInitScript(() => {
      localStorage.setItem('bee.profile.v1', JSON.stringify({ examId: 'ocsc-a-bachelor', examDate: null, startMode: 'scratch', dailyGoal: 20, unlocked: {}, placementPct: null, updatedAt: 1 }));
    });
    await page.goto('/me');
    await expect(page.locator('#consent-banner')).toBeVisible();

    await page.evaluate(() => localStorage.setItem('bee.consent.v1', JSON.stringify({ v: 1, choice: 'essential', at: 1 })));
    await page.goto('/me');
    await expect(page.locator('#consent-banner')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.classList.contains('bee-consent-set'))).toBe(true);
  });
});

test.describe('Cloudflare Web Analytics', () => {
  test('the beacon only on a host with a site token', async ({ page, baseURL }) => {
    // This host's token as committed: none locally and in CI; dev and staging once the owner adds them.
    const token = WEB_ANALYTICS_TOKEN_BY_HOST[new URL(baseURL!).hostname] ?? '';
    const rec = await record(page, { posthog: false });
    await page.goto('/welcome');
    await expect(id(page, 'onboarding-step-intro')).toBeVisible();
    const beacon = page.locator('script[src*="cloudflareinsights"]');
    if (token) {
      await expect(beacon).toHaveCount(1);
      expect(await beacon.getAttribute('data-cf-beacon')).toContain(token);
    } else {
      await expect(beacon).toHaveCount(0);
      await page.goto('/privacy');
      await expect(id(page, 'privacy-page')).toBeVisible();
      expect(rec.beacon).toEqual([]);
    }
    // The head script is in the static HTML (it adds the beacon on hosts that have a token).
    expect(await (await page.request.get('/welcome')).text()).toContain('bee-consent-set');
  });
});

test.describe('privacy and terms pages', () => {
  for (const p of [
    { path: '/privacy', testId: 'privacy-page', title: 'นโยบายความเป็นส่วนตัว', must: ['90 วัน', 'Cloudflare', 'PostHog', 'Google', 'info@formulal.cc', 'FORMULA L CO., LTD.', '0325569001601', '32140', 'GoGo'] },
    { path: '/terms', testId: 'terms-page', title: 'ข้อกำหนดการใช้งาน', must: ['ข้อสอบตัวอย่าง', '90 วัน', 'info@formulal.cc', 'FORMULA L CO., LTD.', '0325569001601', 'GoGo'] },
  ]) {
    test(`${p.path} renders without placeholders or sideways scrolling`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const res = await page.goto(p.path);
      expect(res?.status()).toBe(200);
      // A first-time visitor stays on the page (it is not an app page that needs onboarding).
      await expect(page).toHaveURL(new RegExp(`${p.path}$`));
      await expect(id(page, p.testId)).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(p.title);
      await expect(id(page, 'legal-draft')).toHaveCount(0);
      await expect(id(page, p.testId)).not.toContainText('[อีเมลติดต่อ]');
      await expect(id(page, p.testId)).not.toContainText('[ชื่อนิติบุคคลตามกฎหมาย]');
      for (const text of p.must) await expect(id(page, p.testId)).toContainText(text);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
      await shot(page, `legal-${p.path.slice(1)}`);
      await id(page, 'legal-other-link').click();
      await expect(page).toHaveURL(p.path === '/privacy' ? /\/terms$/ : /\/privacy$/);
      expect(errors, errors.join('\n')).toEqual([]);
    });
  }

  test('linked from the banner, the welcome screen and ฉัน', async ({ page }) => {
    await page.goto('/welcome');
    await id(page, 'consent-privacy-link').click();
    await expect(page).toHaveURL(/\/privacy$/);
    await id(page, 'legal-back').click();
    await expect(page).toHaveURL(/\/welcome$/);
    await id(page, 'welcome-terms-link').click();
    await expect(page).toHaveURL(/\/terms$/);
    await id(page, 'legal-back').click();
    await id(page, 'welcome-privacy-link').click();
    await expect(page).toHaveURL(/\/privacy$/);

    await onboard(page);
    await id(page, 'tab-me').click();
    await id(page, 'me-terms-link').click();
    await expect(page).toHaveURL(/\/terms\?from=me$/);
    await id(page, 'legal-back').click();
    await expect(page).toHaveURL(/\/me$/);
    await id(page, 'me-privacy-link').click();
    await expect(page).toHaveURL(/\/privacy\?from=me$/);
    await id(page, 'legal-back').click();
    await expect(id(page, 'privacy-settings')).toBeVisible();
  });
});
