import { readFileSync } from 'node:fs';

import type { DataExport } from '@beeready/shared';
import { type APIRequestContext, type Page, expect, test } from '@playwright/test';

/**
 * บัญชีและข้อมูล (download my data, delete my account), the home-screen manifest, and the in-app
 * browser notice. Runs at 360x800 and 820x1180 like the smoke test.
 */

const id = (page: Page, testId: string) => page.getByTestId(testId);

const pendingDeletionKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('bee.delete.pending.')));

async function shot(page: Page, name: string, scrollTo?: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  if (scrollTo) await id(page, scrollTo).scrollIntoViewIfNeeded();
  await page.waitForTimeout(400); // let sheets finish fading in
  await page.screenshot({ path: `${dir}/${test.info().project.name}-${name}.png`, fullPage: false });
}

/** A new guest through onboarding (scratch start, goal 20), ending on home. */
async function onboard(page: Page) {
  await page.goto('/?app=gp');
  await expect(page).toHaveURL(/\/welcome$/);
  await id(page, 'onboarding-next').click();
  await id(page, 'exam-option-ocsc-a-bachelor').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'date-unknown').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'start-scratch').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'goal-20').click();
  await id(page, 'onboarding-next').click();
  await expect(page).toHaveURL(/\/$/);
}

/** The signed-in user as the server sees this browser (cookies shared with the page). */
async function me(request: APIRequestContext): Promise<{ id: string } | null> {
  const res = await request.get('/api/me');
  return ((await res.json()) as { user: { id: string } | null }).user;
}

test('a guest downloads their data, then deletes the account and starts fresh', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await onboard(page);
  // The profile reached the server (the export reads it from there).
  await expect.poll(async () => (await (await page.request.get('/api/progress')).json()).profile?.dailyGoal ?? null).toBe(20);
  const before = await me(page.request);
  expect(before).not.toBeNull();

  // ฉัน → บัญชีและข้อมูล
  await id(page, 'tab-me').click();
  await expect(id(page, 'me-account-section')).toBeVisible();
  await id(page, 'account-link').click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(id(page, 'delete-card')).toContainText('ลบบัญชีและข้อมูล');
  await expect(id(page, 'privacy-link')).toHaveAttribute('href', '/kru/privacy');
  expect((await page.request.get('/kru/privacy')).status()).toBe(200);
  await shot(page, 'account-01');

  // Download my data: a JSON file of this learner's data, without the answer key.
  const download = page.waitForEvent('download');
  await id(page, 'download-data').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^beeready-data-\d{4}-\d{2}-\d{2}\.json$/);
  const text = readFileSync((await file.path())!, 'utf8');
  const data = JSON.parse(text) as DataExport;
  expect(data).toMatchObject({ format: 'beeready-data-export', version: 1, account: { id: before!.id, isGuest: true } });
  expect(data.profile).toMatchObject({ examId: 'ocsc-a-bachelor', dailyGoal: 20 });
  expect(text).not.toMatch(/answerIndex|explanation/);
  await expect(id(page, 'download-message')).toContainText('ดาวน์โหลดแล้ว');
  // The page cannot tell whether the file was saved: the same data can be copied instead.
  await expect(id(page, 'copy-data')).toBeVisible();
  await shot(page, 'account-01b-downloaded', 'download-card');

  // Delete: the confirm button waits for the typed word.
  await id(page, 'delete-account').click();
  await expect(id(page, 'delete-dialog')).toBeVisible();
  await expect(id(page, 'delete-confirm')).toBeDisabled();
  await id(page, 'delete-confirm-input').fill('ลบบ');
  await expect(id(page, 'delete-confirm')).toBeDisabled();
  await id(page, 'delete-confirm-input').fill('ลบ');
  await expect(id(page, 'delete-confirm')).toBeEnabled();
  await shot(page, 'account-02-confirm');
  await id(page, 'delete-confirm').click();

  // A short confirmation; the browser is signed out and holds no BeeReady data.
  await expect(id(page, 'account-deleted')).toBeVisible();
  await expect(id(page, 'account-deleted')).toContainText('ลบบัญชีและข้อมูลแล้ว');
  await shot(page, 'account-03-deleted');
  expect(await me(page.request)).toBeNull();
  // Only a fingerprint of the deleted account stays, for other open tabs: not its ID.
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bee.') && k !== 'bee.store.v1'));
  expect(keys).toEqual(['bee.deleted.v1']);
  const marks = await page.evaluate(() => localStorage.getItem('bee.deleted.v1') ?? '');
  expect(marks).not.toContain(before!.id);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('bee.store.v1') ?? '{}'));
  expect(stored.user ?? null).toBeNull();
  expect(stored.pending ?? []).toEqual([]);

  // Starting over is a first visit: onboarding, as a new guest.
  await id(page, 'account-start-over').click();
  await expect(page).toHaveURL(/\/welcome$/);
  await expect.poll(async () => (await me(page.request))?.id ?? null).not.toBeNull();
  expect((await me(page.request))!.id).not.toBe(before!.id);

  expect(errors, errors.join('\n')).toEqual([]);
});

test('a deletion whose answer never arrived is finished on the next visit, before anything is uploaded', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await onboard(page);
  await expect.poll(async () => (await (await page.request.get('/api/progress')).json()).profile?.dailyGoal ?? null).toBe(20);
  const before = await me(page.request);
  expect(before).not.toBeNull();
  const cookies = await context.cookies();

  // The server deletes the account, but the answer is lost on the way back (both tries).
  await page.route('**/api/account/delete', async (route) => {
    await route.fetch();
    await route.abort('failed');
  });
  await page.goto('/account');
  await id(page, 'delete-account').click();
  await id(page, 'delete-confirm-input').fill('ลบ');
  await id(page, 'delete-confirm').click();
  await expect(id(page, 'delete-error')).toContainText('ลบไม่สำเร็จ');
  const [pendingKey] = await pendingDeletionKeys(page);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), pendingKey!)).toMatchObject({ userId: before!.id });
  expect(await page.evaluate(() => localStorage.getItem('bee.profile.v1'))).not.toBeNull();

  // The next visit, with the old cookies still in the browser: the app asks the server about that
  // request, learns the account is gone, and wipes this device like a normal deletion.
  await page.unroute('**/api/account/delete');
  await context.addCookies(cookies);
  await page.goto('/?app=gp');
  await expect.poll(() => pendingDeletionKeys(page)).toEqual([]);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('bee.profile.v1'))).toBeNull();
  await expect.poll(async () => (await me(page.request))?.id ?? null).not.toBeNull();
  const after = (await me(page.request))!;
  expect(after.id).not.toBe(before!.id);
  // The new guest got nothing of the deleted account.
  const progress = await page.request.get('/api/progress');
  expect(progress.status()).toBe(200);
  expect(((await progress.json()) as { profile: unknown }).profile).toBeNull();

  expect(errors, errors.join('\n')).toEqual([]);
});

test('another open tab of a deleted guest uploads none of its unsent sets and keeps the next account saved', async ({ page, context }) => {
  await onboard(page);
  await expect.poll(async () => (await (await page.request.get('/api/progress')).json()).profile?.dailyGoal ?? null).toBe(20);
  const before = (await me(page.request))!;

  // A second tab of the same guest finishes a lesson while its set cannot be sent.
  const other = await context.newPage();
  await other.route('**/api/attempts', (route) => route.abort('failed'));
  await other.goto('/?app=gp');
  await id(other, 'unit-start').first().click();
  await expect(id(other, 'lesson-progress')).toBeVisible();
  for (let i = 0; i < 20; i++) {
    if (await id(other, 'lesson-summary').isVisible()) break;
    await id(other, 'choice-0').click();
    await id(other, 'check-button').click();
    await expect(id(other, 'feedback-sheet')).toBeVisible();
    await id(other, 'continue-button').click();
  }
  await id(other, 'summary-done').click();
  const stored = () => other.evaluate(() => JSON.parse(localStorage.getItem('bee.store.v1') ?? '{}') as { user?: { id: string } | null; pending?: unknown[]; server?: unknown });
  await expect.poll(async () => (await stored()).pending?.length ?? 0).toBe(1);

  // The first tab deletes the account.
  await id(page, 'tab-me').click();
  await id(page, 'account-link').click();
  await id(page, 'delete-account').click();
  await id(page, 'delete-confirm-input').fill('ลบ');
  await id(page, 'delete-confirm').click();
  await expect(id(page, 'account-deleted')).toBeVisible();

  // The first tab starts again as a new guest, whose state is saved in this browser.
  await id(page, 'account-start-over').click();
  await onboard(page);
  await expect.poll(async () => (await (await page.request.get('/api/progress')).json()).profile?.dailyGoal ?? null).toBe(20);
  const after = (await me(page.request))!;
  expect(after.id).not.toBe(before.id);
  await expect.poll(async () => (await stored()).user?.id).toBe(after.id);
  // ...including what only this device has: a mock exam in progress.
  await id(page, 'tab-practice').click();
  await id(page, 'mock-start-mock-1').click();
  await id(page, 'exam-start').click();
  await id(page, 'choice-0').click();
  const draftOwner = () => other.evaluate(() => JSON.parse(localStorage.getItem('bee.exam.mock-1') ?? 'null')?.owner ?? null);
  await expect.poll(draftOwner).toBe(after.id);

  // The other tab (its sync failed, so it is not "ok") comes back online: it drops the deleted
  // guest's set without writing it over the new guest's saved state, and adopts that state.
  await other.unroute('**/api/attempts');
  await other.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(async () => {
    const s = await stored();
    return s.user?.id === after.id && !!s.server && (s.pending?.length ?? 0) === 0;
  }).toBe(true);
  expect(await other.evaluate(() => JSON.parse(localStorage.getItem('bee.profile.v1') ?? 'null')?.dailyGoal)).toBe(20);
  expect(await draftOwner()).toBe(after.id);
  expect((await me(other.request))!.id).toBe(after.id);
  const progress = await other.request.get('/api/progress');
  expect(progress.status()).toBe(200);
  expect(((await progress.json()) as { totals: { attempts: number } }).totals.attempts).toBe(0);
});

test('a delete request with no outcome yet: syncing waits for it, then carries on with the same account', async ({ page }) => {
  await onboard(page);
  await expect.poll(async () => (await (await page.request.get('/api/progress')).json()).profile?.dailyGoal ?? null).toBe(20);
  const before = (await me(page.request))!;

  // The request never reaches the server (both tries), so there is no receipt yet.
  await page.route('**/api/account/delete', (route) => route.abort('failed'));
  await page.goto('/account');
  await id(page, 'delete-account').click();
  await id(page, 'delete-confirm-input').fill('ลบ');
  await id(page, 'delete-confirm').click();
  await expect(id(page, 'delete-error')).toContainText('ลบไม่สำเร็จ');
  await page.unroute('**/api/account/delete');

  // Next visit: "no such deletion" is not final yet, so nothing is created, adopted or uploaded.
  const calls: string[] = [];
  page.on('request', (r) => calls.push(new URL(r.url()).pathname));
  await page.goto('/?app=gp');
  await expect.poll(() => calls.filter((p) => p === '/api/account/deletion').length).toBeGreaterThan(0);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  expect(calls.filter((p) => p === '/api/me' || p === '/api/attempts' || p === '/api/progress')).toEqual([]);
  const [pendingKey] = await pendingDeletionKeys(page);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.userId, pendingKey!)).toBe(before.id);

  // A profile edit meanwhile stays on this device: the session might be someone else's by now.
  await page.goto('/welcome?edit=1');
  for (let i = 0; i < 3; i++) await id(page, 'onboarding-next').click();
  await id(page, 'goal-30').click();
  await id(page, 'onboarding-next').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('bee.profile.v1') ?? 'null')?.dailyGoal)).toBe(30);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  expect(calls.filter((p) => p === '/api/profile' || p === '/api/me' || p === '/api/attempts' || p === '/api/progress')).toEqual([]);

  // Another tab retries just as this tab is about to get a negative receipt for the old timestamp.
  const statusPath = '**/api/account/deletion?*';
  await page.route(statusPath, async (route) => {
    const response = await route.fetch();
    await page.evaluate((key) => {
      const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
      localStorage.setItem(key, JSON.stringify({ ...saved, at: Date.now() - 6 * 60_000 }));
    }, pendingKey!);
    await route.fulfill({ response });
  });
  const agePending = () => page.evaluate((key) => {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...saved, at: Date.now() - 10 * 60_000 }));
    window.dispatchEvent(new Event('online'));
  }, pendingKey!);
  const lookup = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/account/deletion');
  await agePending();
  expect((await lookup).status()).toBe(404);
  await expect(id(page, 'tab-me')).toBeVisible();
  expect(await pendingDeletionKeys(page)).toContain(pendingKey);
  expect(calls.filter((p) => p === '/api/profile' || p === '/api/me' || p === '/api/attempts' || p === '/api/progress')).toEqual([]);
  await page.unroute(statusPath);

  // An unchanged, expired record can now be retired, allowing the profile edit to upload.
  await agePending();
  await expect.poll(() => pendingDeletionKeys(page)).toEqual([]);
  await expect.poll(() => calls.filter((p) => p === '/api/progress').length).toBeGreaterThan(0);
  expect((await me(page.request))!.id).toBe(before.id);
  await expect.poll(async () => (await (await page.request.get('/api/progress')).json()).profile?.dailyGoal ?? null).toBe(30);
});

test('a mock exam in progress is resumed only by the account that started it', async ({ page }) => {
  await onboard(page);
  await expect.poll(async () => (await me(page.request))?.id ?? null).not.toBeNull();
  const user = (await me(page.request))!;
  await id(page, 'tab-practice').click();
  await id(page, 'mock-start-mock-1').click();
  await id(page, 'exam-start').click();
  await id(page, 'choice-0').click();
  await expect(id(page, 'exam-timer')).toBeVisible();
  const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem('bee.exam.mock-1') ?? 'null') as { owner?: string | null } | null);
  await expect.poll(async () => (await draft())?.owner).toBe(user.id);

  await page.reload();
  await expect(id(page, 'exam-timer')).toBeVisible();

  // The same saved exam, started by another account on this device: not resumed.
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('bee.exam.mock-1') ?? '{}');
    localStorage.setItem('bee.exam.mock-1', JSON.stringify({ ...saved, owner: 'another-account' }));
  });
  await page.reload();
  await expect(id(page, 'exam-intro')).toBeVisible();
  await expect(id(page, 'exam-timer')).toHaveCount(0);
});

test('a mock exam open in another tab is dropped when its account is deleted, and never resumed', async ({ page, context }) => {
  await onboard(page);
  await expect.poll(async () => (await me(page.request))?.id ?? null).not.toBeNull();
  const user = (await me(page.request))!;

  // Another tab of the same guest is in the middle of a mock exam.
  const other = await context.newPage();
  await other.goto('/practice');
  await id(other, 'mock-start-mock-1').click();
  await id(other, 'exam-start').click();
  await id(other, 'choice-0').click();
  const draft = () => other.evaluate(() => localStorage.getItem('bee.exam.mock-1'));
  await expect.poll(async () => JSON.parse((await draft()) ?? 'null')?.owner).toBe(user.id);
  const saved = (await draft())!;
  const profile = (await other.evaluate(() => localStorage.getItem('bee.profile.v1')))!;

  // The first tab deletes the account.
  await id(page, 'tab-me').click();
  await id(page, 'account-link').click();
  await id(page, 'delete-account').click();
  await id(page, 'delete-confirm-input').fill('ลบ');
  await id(page, 'delete-confirm').click();
  await expect(id(page, 'account-deleted')).toBeVisible();
  expect(await draft()).toBeNull();

  // The open exam is invalidated by the other tab's deletion.
  await expect(id(other, 'exam-intro')).toBeVisible();
  expect(await draft()).toBeNull();

  // A copy written back by an older page is not resumed by a fresh tab either, even before that
  // tab knows which account it has (exam settings kept, so the exam screen opens).
  await other.evaluate(([copy, settings]) => {
    localStorage.setItem('bee.exam.mock-1', copy!);
    localStorage.setItem('bee.profile.v1', settings!);
  }, [saved, profile]);
  const fresh = await context.newPage();
  await fresh.goto('/exam?id=mock-1');
  await expect(id(fresh, 'exam-intro')).toBeVisible();
  expect(await draft()).toBeNull();
});

/** The store this browser saved (any tab may have written it last). */
const savedStore = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('bee.store.v1') ?? '{}') as {
        user?: { id: string } | null;
        pending?: unknown[];
        server?: unknown;
      },
  );

/** Finishes the first lesson on home while its set cannot be sent: it stays queued on this device. */
async function finishLessonUnsent(page: Page) {
  await page.route('**/api/attempts', (route) => route.abort('failed'));
  await id(page, 'tab-learn').click();
  await id(page, 'unit-start').first().click();
  await expect(id(page, 'lesson-progress')).toBeVisible();
  for (let i = 0; i < 20; i++) {
    if (await id(page, 'lesson-summary').isVisible()) break;
    await id(page, 'choice-0').click();
    await id(page, 'check-button').click();
    await expect(id(page, 'feedback-sheet')).toBeVisible();
    await id(page, 'continue-button').click();
  }
  await id(page, 'summary-done').click();
  await expect.poll(async () => (await savedStore(page)).pending?.length ?? 0).toBe(1);
}

test("a tab whose account changes during a mock exam resumes that account's own exam, not the intro", async ({ page, context }) => {
  await onboard(page);
  await expect.poll(async () => (await me(page.request))?.id ?? null).not.toBeNull();
  const first = (await me(page.request))!;
  await id(page, 'tab-practice').click();
  await id(page, 'mock-start-mock-1').click();
  await id(page, 'exam-start').click();
  await id(page, 'choice-0').click();
  const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem('bee.exam.mock-1') ?? 'null') as { owner?: string | null } | null);
  await expect.poll(async () => (await draft())?.owner).toBe(first.id);

  // The guest's session ends, and another tab becomes a new guest who starts the same exam and
  // gets to question 5.
  await context.clearCookies();
  const other = await context.newPage();
  await other.goto('/practice');
  await expect.poll(async () => (await me(other.request))?.id ?? null).not.toBeNull();
  const second = (await me(other.request))!;
  expect(second.id).not.toBe(first.id);
  await expect.poll(async () => (await savedStore(other)).user?.id).toBe(second.id);
  await id(other, 'mock-start-mock-1').click();
  await id(other, 'exam-start').click();
  for (let i = 0; i < 4; i++) await id(other, 'exam-next').click();
  await expect(id(other, 'exam-position')).toContainText('ข้อ 5/');
  await expect.poll(async () => (await draft())?.owner).toBe(second.id);

  // The first tab syncs and finds the new account: its exam on screen goes, and the new account's
  // own exam is resumed where it was (the intro's start would overwrite it).
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(id(page, 'exam-position')).toContainText('ข้อ 5/');
  await expect(id(page, 'exam-intro')).toHaveCount(0);
  expect((await draft())?.owner).toBe(second.id);
});

test("a guest's unsent sets are not handed to the account that replaces its session", async ({ page, context }) => {
  await onboard(page);
  await expect.poll(async () => (await (await page.request.get('/api/progress')).json()).profile?.dailyGoal ?? null).toBe(20);
  const first = (await me(page.request))!;
  await finishLessonUnsent(page);

  // The guest's session ends (expired, or deleted where this browser cannot tell), and another
  // tab of this browser becomes a new guest.
  await context.clearCookies();
  const other = await context.newPage();
  await other.goto('/?app=gp');
  await expect.poll(async () => (await me(other.request))?.id ?? null).not.toBeNull();
  const second = (await me(other.request))!;
  expect(second.id).not.toBe(first.id);

  // Both tabs end up on the new guest, with the old guest's set dropped, never sent to the new one.
  await page.unroute('**/api/attempts');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(async () => {
    const s = await savedStore(page);
    return s.user?.id === second.id && !!s.server && (s.pending?.length ?? 0) === 0;
  }).toBe(true);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const progress = (await (await page.request.get('/api/progress')).json()) as { totals: { attempts: number }; profile: { dailyGoal: number } | null };
  expect(progress.totals.attempts).toBe(0);
  // Exam settings stay, as device preferences.
  expect(progress.profile?.dailyGoal).toBe(20);
});

test('a Google sign-in started from a guest takes over its unsent sets and its mock exam in progress', async ({ page }) => {
  // Google sign-in switched on, as on beeready-dev (local and CI runs have no Google client).
  await page.route('**/api/features', (route) =>
    route.fulfill({ json: { google: true, line: false, emailVerification: false, env: 'localhost' }, headers: { 'Cache-Control': 'no-store' } }),
  );
  await onboard(page);
  await expect.poll(async () => (await (await page.request.get('/api/progress')).json()).profile?.dailyGoal ?? null).toBe(20);
  const guest = (await me(page.request))!;
  await finishLessonUnsent(page);
  await page.evaluate((owner) => localStorage.setItem('bee.exam.mock-1', JSON.stringify({ v: 1, owner })), guest.id);

  // ฉัน → Google. The trip to Google is skipped: it comes straight back, signed in as a Google
  // account (the guest's saved progress is moved on the server, as Better Auth links them).
  const google = { id: 'google-user-e2e', name: 'Google User', image: null, isAnonymous: false };
  await page.route('**/api/auth/sign-in/social', async (route) => {
    await page.route('**/api/me', (r) => r.fulfill({ json: { user: google, sessionSource: 'database' } }));
    await route.fulfill({ json: { url: '/me?from=google', redirect: true } });
  });
  await id(page, 'tab-me').click();
  await expect(id(page, 'google-signin')).toBeEnabled();
  await id(page, 'google-signin').click();
  await expect(page).toHaveURL(/from=google/);

  // The unsent set stays queued for the Google account, and the exam in progress is now its own.
  await expect.poll(async () => (await savedStore(page)).user?.id).toBe(google.id);
  expect((await savedStore(page)).pending).toHaveLength(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('bee.exam.mock-1') ?? 'null')?.owner)).toBe(google.id);
});

test('download my data sends the sets finished on this device first, and makes no file without them', async ({ page }) => {
  await onboard(page);
  await expect.poll(async () => (await (await page.request.get('/api/progress')).json()).profile?.dailyGoal ?? null).toBe(20);
  await finishLessonUnsent(page);

  // While the set cannot be sent, there is no file, and the delete dialog says what would be lost.
  await id(page, 'tab-me').click();
  await id(page, 'account-link').click();
  await id(page, 'download-data').click();
  await expect(id(page, 'download-message')).toContainText('ยังไม่ได้ส่งขึ้นระบบ');
  await expect(id(page, 'copy-data')).toHaveCount(0);
  await id(page, 'delete-account').click();
  await expect(id(page, 'delete-unsent')).toContainText('1 ชุด');
  await id(page, 'delete-cancel').click();

  // Once it can be sent, the download sends it first, and the file has it.
  await page.unroute('**/api/attempts');
  const download = page.waitForEvent('download');
  await id(page, 'download-data').click();
  const data = JSON.parse(readFileSync((await (await download).path())!, 'utf8')) as DataExport;
  expect(data.attempts.map((a) => a.kind)).toEqual(['lesson']);
  expect((await savedStore(page)).pending).toEqual([]);
});

test('a Google upgrade merges stored unsent sets from another tab instead of overwriting them', async ({ page }) => {
  await page.route('**/api/features', (route) =>
    route.fulfill({ json: { google: true, line: false, emailVerification: false, env: 'localhost' }, headers: { 'Cache-Control': 'no-store' } }),
  );
  await onboard(page);
  await expect.poll(async () => (await (await page.request.get('/api/progress')).json()).profile?.dailyGoal ?? null).toBe(20);
  await finishLessonUnsent(page);

  // Write the upgrade marker for this guest without leaving the page, so the guest's unsent set stays in memory.
  const google = { id: 'google-merge-e2e', name: 'Google Merge', image: null, isAnonymous: false };
  await page.route('**/api/auth/sign-in/social', (route) => route.fulfill({ status: 500, json: { error: 'paused' } }));
  await id(page, 'tab-me').click();
  await expect(id(page, 'google-signin')).toBeEnabled();
  await id(page, 'google-signin').click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('bee.upgrade.v1') ?? '')).not.toBe('');

  // Simulate another tab having already saved an unsent set for the Google account.
  await page.evaluate((g) => {
    const cur = JSON.parse(localStorage.getItem('bee.store.v1') ?? '{}') as { pending?: { id: string }[]; results?: Record<string, unknown> };
    const otherAttempt = { ...(cur.pending?.[0] ?? {}), id: 'other-tab-attempt' };
    localStorage.setItem(
      'bee.store.v1',
      JSON.stringify({ user: g, server: null, pending: [otherAttempt], results: { 'other-tab-attempt': { id: 'other-tab-attempt' } } }),
    );
  }, google);
  await page.route('**/api/me', (r) => r.fulfill({ json: { user: google, sessionSource: 'database' } }));
  await page.route('**/api/progress', (r) => r.fulfill({ json: { totals: { attempts: 0 }, profile: null, today: { day: '2026-12-19', questions: 0, correct: 0, xp: 0 }, streak: { current: 0, longest: 0, practisedToday: false, atRisk: false }, topics: [], recentMocks: [] } }));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));

  await expect.poll(async () => (await savedStore(page)).user?.id).toBe(google.id);
  const pendingIds = ((await savedStore(page)).pending ?? []).map((p) => (p as { id: string }).id);
  expect(pendingIds).toContain('other-tab-attempt');
  expect(pendingIds).toHaveLength(2);
});

test('download my data with a gone session does not create a replacement guest or drop unsent sets', async ({ page, context }) => {
  await onboard(page);
  await expect.poll(async () => (await (await page.request.get('/api/progress')).json()).profile?.dailyGoal ?? null).toBe(20);
  await finishLessonUnsent(page);

  await id(page, 'tab-me').click();
  await id(page, 'account-link').click();
  await context.clearCookies();

  await id(page, 'download-data').click();
  await expect(id(page, 'download-message')).toContainText('บัญชีในเบราว์เซอร์นี้เปลี่ยนไปแล้ว');
  expect(await me(page.request)).toBeNull();
  expect((await savedStore(page)).pending).toHaveLength(1);
});

test('the home-screen manifest is served, with valid icons', async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-360', 'same manifest and icons on every screen');
  const res = await request.get('/manifest.webmanifest');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('application/manifest+json');
  const manifest = (await res.json()) as {
    name: string;
    short_name: string;
    display: string;
    start_url: string;
    scope: string;
    lang: string;
    theme_color: string;
    background_color: string;
    icons: { src: string; sizes: string; type: string; purpose: string }[];
  };
  expect(manifest).toMatchObject({ display: 'standalone', start_url: '/', scope: '/', lang: 'th', theme_color: '#FBF7EF', background_color: '#FBF7EF' });
  expect(manifest.name).toContain('BeeReady');
  expect(manifest.short_name).toMatch(/[฀-๿]/); // Thai
  const sizes = (purpose: string) => manifest.icons.filter((i) => i.purpose === purpose).map((i) => i.sizes);
  expect(sizes('any')).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(sizes('maskable')).toEqual(expect.arrayContaining(['512x512']));

  // Every icon is a PNG of the size it claims.
  const pngSize = (buf: Buffer) => `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`;
  for (const icon of manifest.icons) {
    const img = await request.get(icon.src);
    expect(img.status(), icon.src).toBe(200);
    expect(img.headers()['content-type']).toBe('image/png');
    const body = await img.body();
    expect(body.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect(pngSize(body), icon.src).toBe(icon.sizes);
  }

  // The page links the manifest and has the iOS home-screen tags and icon.
  await page.goto('/welcome');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content', 'default');
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', manifest.short_name);
  const touch = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
  const touchImg = await request.get(touch!);
  expect(touchImg.headers()['content-type']).toBe('image/png');
  expect(pngSize(await touchImg.body())).toBe('180x180');
  // No service worker is registered.
  expect(await page.evaluate(async () => (navigator.serviceWorker ? (await navigator.serviceWorker.getRegistrations()).length : 0))).toBe(0);
});

test.describe('inside LINE', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Linux; Android 13; SM-A536E Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0.6422.165 Mobile Safari/537.36 Line/14.9.1/IAB',
  });

  test('practice works with no warning; ฉัน explains once how to open in Chrome', async ({ page }) => {
    await onboard(page);
    await expect(id(page, 'unit-start').first()).toBeVisible();
    await expect(id(page, 'in-app-notice')).toHaveCount(0);
    await expect(id(page, 'in-app-sheet')).toHaveCount(0);

    await id(page, 'tab-me').click();
    await expect(id(page, 'in-app-notice')).toContainText('LINE');
    await expect(id(page, 'install-hint')).toHaveCount(0);
    await shot(page, 'inapp-01-notice', 'in-app-notice');
    await id(page, 'in-app-notice-how').click();
    await expect(id(page, 'in-app-sheet')).toBeVisible();
    // LINE opens a link outside when it carries openExternalBrowser=1.
    await expect(id(page, 'in-app-open')).toContainText('เปิดใน Chrome');
    await expect(id(page, 'in-app-copy')).toBeVisible();
    await shot(page, 'inapp-02-sheet');
    await id(page, 'in-app-close').click();

    // Once: not shown again on the next visit.
    await page.reload();
    await expect(id(page, 'me-account-section')).toBeVisible();
    await expect(id(page, 'in-app-notice')).toHaveCount(0);
  });
});

test.describe('inside Facebook on iPhone', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.40.99;FBBV/615316484;FBDV/iPhone14,5;FBMD/iPhone;FBSN/iOS;FBSV/17.5;FBSS/3;FBID/phone;FBLC/th_TH;FBOP/5;FBRV/617458530]',
  });

  test('the Google button explains why sign-in needs Safari instead of starting it', async ({ page }) => {
    // Google sign-in switched on, as on beeready-dev (local and CI runs have no Google client).
    await page.route('**/api/features', (route) =>
      route.fulfill({ json: { google: true, line: false, env: 'localhost' }, headers: { 'Cache-Control': 'no-store' } }),
    );
    await onboard(page);
    await id(page, 'tab-me').click();
    // Enabled once the app has its guest session and the features (a refused guest sign-up leaves it
    // disabled, "เร็ว ๆ นี้"): fail here rather than wait out the test timeout on the click.
    await expect(id(page, 'google-signin')).toBeEnabled();
    await id(page, 'google-signin').click();
    await expect(id(page, 'in-app-sheet')).toBeVisible();
    await expect(id(page, 'in-app-sheet')).toContainText('disallowed_useragent');
    // Facebook on iPhone has no way to open Safari from a link: the menu steps, and copy link.
    await expect(id(page, 'in-app-open')).toHaveCount(0);
    await expect(id(page, 'in-app-steps')).toContainText('Safari');
    await expect(id(page, 'in-app-copy')).toBeVisible();
    await shot(page, 'inapp-03-google');
    await id(page, 'in-app-close').click();
    await expect(id(page, 'in-app-sheet')).toBeHidden();
    await expect(page).toHaveURL(/\/me$/); // no trip to Google
  });
});

test.describe('add to home screen', () => {
  test.describe('Safari on iPhone', () => {
    test.use({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    });

    test('ฉัน shows the Share-menu steps until closed', async ({ page }) => {
      await onboard(page);
      await id(page, 'tab-me').click();
      await expect(id(page, 'install-steps-ios')).toContainText('เพิ่มไปยังหน้าจอโฮม');
      await expect(id(page, 'in-app-notice')).toHaveCount(0);
      await shot(page, 'install-01-ios', 'install-hint');
      await id(page, 'install-hint-close').click();
      await expect(id(page, 'install-hint')).toHaveCount(0);
      await page.reload();
      await expect(id(page, 'me-account-section')).toBeVisible();
      await expect(id(page, 'install-hint')).toHaveCount(0);
    });
  });

  test.describe('Chrome on Android', () => {
    test.use({
      userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    });

    test("ฉัน offers Chrome's install prompt when the browser has one", async ({ page }) => {
      await onboard(page);
      await id(page, 'tab-me').click();
      // Before Chrome offers to install: the menu steps.
      await expect(id(page, 'install-steps-android')).toBeVisible();
      // Chrome fires beforeinstallprompt (simulated: a local http origin is not installable).
      await page.evaluate(() => {
        const w = window as unknown as { __prompted: number };
        w.__prompted = 0;
        const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
          prompt: async () => {
            w.__prompted += 1;
          },
          userChoice: Promise.resolve({ outcome: 'accepted' as const }),
        });
        window.dispatchEvent(e);
      });
      await expect(id(page, 'install-button')).toBeVisible();
      await shot(page, 'install-02-android', 'install-hint');
      await id(page, 'install-button').click();
      await expect.poll(() => page.evaluate(() => (window as unknown as { __prompted: number }).__prompted)).toBe(1);
      await expect(id(page, 'install-hint')).toHaveCount(0);
    });
  });
});
