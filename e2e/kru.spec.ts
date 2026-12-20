import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { KeyedQuestion, KruOpenAttemptResponse } from '@beeready/shared';
import { expect, test } from '@playwright/test';

/** The ครูผู้ช่วย screens (/kru). Answers come from the source content, as in smoke.spec.ts. */
const key = new Map<string, KeyedQuestion>(
  ['a-analysis', 'a-english', 'a-teacher'].flatMap((f) =>
    (JSON.parse(readFileSync(path.join(__dirname, `../content/kru/questions/${f}.json`), 'utf8')) as { questions: KeyedQuestion[] }).questions.map(
      (q) => [q.id, q] as const,
    ),
  ),
);

/** A new email learner with a profile (register step 1 done), signed in on this page. */
async function signUp(page: import('@playwright/test').Page, baseURL: string) {
  // Check features before signing up so we never create unverified @example.com users or trigger
  // bounced Resend mail when email verification is enabled on the target Worker.
  const featuresRes = await page.request.get('/api/features');
  if (featuresRes.ok()) {
    const features = (await featuresRes.json()) as { emailVerification?: boolean };
    test.skip(features.emailVerification === true, 'email verification is on: skipping @example.com sign-up');
  }
  await page.goto('/login');
  // Writes from a page carry its Origin (the Worker and Better Auth check it).
  const headers = { origin: new URL(baseURL).origin };
  const res = await page.request.post('/api/auth/sign-up/email', {
    headers,
    data: { name: 'e2e', email: `kru-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`, password: 'password123' },
  });
  expect(res.status(), await res.text()).toBe(200);
  const body = (await res.json()) as { token: string | null; user: { id: string } };
  // Fallback for older servers that do not expose emailVerification on /api/features.
  test.skip(body.token === null, 'email verification is on: sign-up gives no session here');
  const userId = body.user.id;
  const profile = await page.request.put('/api/kru/profile', {
    headers,
    data: { expectUserId: userId, nickname: 'e2e', fullName: '', birthday: null, avatar: { id: 'bee', color: '#F6B23E' }, notebook: { goal: '', why: '', affirmation: '' } },
  });
  expect(profile.status()).toBe(200);
  return headers;
}

test('a full set shows its score by subject marks on the results screen', async ({ page, baseURL }) => {
  const headers = await signUp(page, baseURL!);
  const open = (await (await page.request.post('/api/kru/sets/a-full-1/start', { headers, data: {} })).json()) as KruOpenAttemptResponse;
  // Analysis (100 marks) all wrong, English and Good teacher (50 + 50) all right: 20 of 30, but 50%.
  const answers = open.questions.map((q) => {
    const k = key.get(q.id)!;
    return { questionId: q.id, choice: q.subjectId === 'a-analysis' ? (k.answerIndex + 1) % k.choices.length : k.answerIndex };
  });
  expect((await page.request.post(`/api/kru/attempts/${open.attemptId}/submit`, {
    headers,
    // Sent as the page the start gave (its own page number), from the empty state it began with.
    data: { answers, epoch: open.pageEpoch, base: { epoch: open.savedEpoch, seq: open.savedSeq } },
  })).status()).toBe(200);

  await page.goto(`/kru/attempt?id=${open.attemptId}`);
  await expect(page.getByTestId('result-pct')).toHaveText('50%');
  await expect(page.getByTestId('result-score')).toContainText('ถูก 20 จาก 30 ข้อ');
  await expect(page.getByTestId('result-score')).toContainText('ยังไม่ผ่าน');
});

test('a part of a page that fails to load says why in a toast', async ({ page, baseURL }) => {
  await signUp(page, baseURL!);
  // The lessons list never answers (offline): the rest of the ภาค page still shows.
  await page.route('**/api/kru/lessons', (route) => route.abort('internetdisconnected'));
  await page.goto('/kru/part?id=a');
  await expect(page.getByTestId('kru-toast')).toContainText('เชื่อมต่ออินเทอร์เน็ตไม่ได้');
  await page.getByRole('button', { name: 'ปิดข้อความ' }).click();
  await expect(page.getByTestId('kru-toast')).toHaveCount(0);
});

test('answers whose save never arrived come back when the test is opened again', async ({ page, baseURL }) => {
  const headers = await signUp(page, baseURL!);
  const open = (await (await page.request.post('/api/kru/sets/a-full-1/start', { headers, data: {} })).json()) as KruOpenAttemptResponse;
  const q = open.questions[0]!;
  // Every save is lost (offline), then the learner reopens the test.
  await page.route('**/api/kru/attempts/*/state', (route) => route.abort('internetdisconnected'));
  await page.goto(`/kru/attempt?id=${open.attemptId}`);
  await page.getByTestId(`choice-${q.id}-2`).click();
  await expect(page.getByTestId('test-unsaved')).toBeVisible();
  await page.unroute('**/api/kru/attempts/*/state');
  // The reopened page saves the kept answer as its own.
  const saved = page.waitForResponse((r) => r.url().endsWith(`/attempts/${open.attemptId}/state`) && r.request().method() === 'PUT');
  await page.reload();
  expect((await saved).status()).toBeLessThan(300);
  const res = await page.request.post(`/api/kru/attempts/${open.attemptId}/open`, { headers, data: {} });
  expect(((await res.json()) as KruOpenAttemptResponse).state?.answers[q.id]).toBe(2);
});

test('the privacy and terms pages open without signing in', async ({ page }) => {
  await page.goto('/kru/privacy');
  await expect(page.getByTestId('privacy-doc')).toContainText('สิทธิของคุณ');
  await page.goto('/kru/terms');
  await expect(page.getByTestId('terms-doc')).toContainText('กฎหมายที่ใช้บังคับ');
  expect(new URL(page.url()).pathname).toBe('/kru/terms');
});

test('the login page links to forgot-password and the forgot-password page opens publicly', async ({ page }) => {
  await page.goto('/login');
  const forgotLink = page.getByRole('link', { name: 'ลืมรหัสผ่าน?' });
  await expect(forgotLink).toBeVisible();
  await expect(forgotLink).toHaveAttribute('href', '/forgot-password');
  await forgotLink.click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole('textbox')).toBeVisible();
});

test('Profile deletes the account and its data after typing the word', async ({ page, baseURL }) => {
  await signUp(page, baseURL!);
  await page.goto('/kru/profile');
  await page.getByTestId('delete-account').click();
  await expect(page.getByTestId('delete-confirm')).toBeDisabled();
  await page.getByTestId('delete-confirm-input').fill('ลบ');
  await page.getByTestId('delete-confirm').click();
  await expect(page.getByTestId('account-deleted')).toBeVisible();
  // The session is gone with the account.
  expect((await page.request.get('/api/kru/me')).status()).toBe(401);
});

test('All lessons searches, filters with live counts, and clears an empty result', async ({ page, baseURL }, testInfo) => {
  await signUp(page, baseURL!);
  await page.goto('/kru/lessons?part=a');
  const cards = page.getByTestId('kru-lessons').locator('[data-testid^="lesson-card-"]');
  await expect(cards.first()).toBeVisible();
  const total = await cards.count();
  expect(total).toBeGreaterThan(1);
  // Phones show search + subject chips only (L's pick 3A, no filter button), so the filter popup is checked on wider screens.
  if (testInfo.project.name !== 'phone-360') {
    // Nothing is rated yet: the popup's button says how many it will show before applying.
    await page.getByTestId('lesson-filter').click();
    await page.getByTestId('filter-status-understood').click();
    await expect(page.getByTestId('lesson-filter-apply')).toHaveText('แสดง 0 บท');
    await page.getByTestId('filter-status-unrated').click();
    await expect(page.getByTestId('lesson-filter-apply')).toHaveText(`แสดง ${total} บท`);
    await page.getByTestId('filter-status-understood').click();
    await page.getByTestId('lesson-filter-apply').click();
    await expect(page.getByTestId('lessons-empty')).toBeVisible();
    await page.getByTestId('lessons-empty').getByRole('button', { name: 'ล้างตัวกรอง' }).click();
    await expect(cards).toHaveCount(total);
  }
  // A search that matches nothing shows the no-results state too.
  await page.getByTestId('lesson-search').fill('zzzz-no-such-lesson');
  await expect(page.getByTestId('lessons-empty')).toBeVisible();
});

test('Profile picks major-06 and persists it after reload', async ({ page, baseURL }) => {
  await signUp(page, baseURL!);
  await page.goto('/kru/profile');
  await page.getByTestId('edit-info').click();
  await expect(page.getByTestId('major-picker')).toBeVisible();
  const majorOption = page.getByTestId('major-option-major-06');
  await expect(majorOption).toContainText('คอมพิวเตอร์');
  await majorOption.click();
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/kru/profile') && r.request().method() === 'PUT');
  await page.getByTestId('info-save').click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId('profile-major-value')).toContainText('คอมพิวเตอร์');
  await page.reload();
  await expect(page.getByTestId('profile-major-value')).toContainText('คอมพิวเตอร์');
});

test('Flashcards page loads cleanly without errors', async ({ page, baseURL }) => {
  await signUp(page, baseURL!);
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  const res = await page.goto('/kru/flashcards');
  expect(res?.status()).toBe(200);
  await expect(page.getByTestId('kru-flashcards')).toBeVisible();
  // Bundled mode serves an empty state; R2-seeded mode renders interactive flashcards.
  const readyState = page.getByTestId('flashcards-empty').or(page.getByTestId('flashcard-card'));
  await expect(readyState).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('the site root is the landing page, and a signed-in member goes straight into the app', async ({ page, baseURL }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('section.s-hero h1')).toBeVisible();
  await signUp(page, baseURL!);
  await page.goto('/');
  await expect(page).toHaveURL(/\/kru\/?$/);
});

test('landing hides the old register form, redirects CTAs to /login, and BeeReady logo returns home properly', async ({ page, baseURL }) => {
  // Landing page has no outdated email-only register form; CTA redirects to /login.
  await page.goto('/');
  await expect(page.locator('#register')).toHaveCount(0);
  await expect(page.locator('#lreg')).toHaveCount(0);
  await page.getByRole('link', { name: /สมัครฟรี \d+ วัน/ }).click();
  await expect(page).toHaveURL(/\/login\/?$/);

  // Legacy /kru/login URLs redirect cleanly preserving query parameters.
  await page.goto('/kru/login?verified=1');
  await expect(page).toHaveURL(/\/login\?verified=1$/);
  await expect(page.getByTestId('email-verified')).toBeVisible();

  // Login buttons render brand icons.
  for (const id of ['login-tab-email', 'login-tab-phone', 'signin-line', 'signin-google', 'signin-apple']) {
    await expect(page.getByTestId(id).locator('svg')).toBeVisible();
  }

  // Signed-out BeeReady logo click returns to the server-served landing page (/).
  await page.getByRole('link', { name: 'BeeReady หน้าแรก' }).first().click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('section.s-hero h1')).toBeVisible();

  // Signed-in BeeReady logo click returns to /kru home.
  await signUp(page, baseURL!);
  await page.goto('/kru/profile');
  await page.getByRole('link', { name: 'BeeReady หน้าแรก' }).first().click();
  await expect(page).toHaveURL(/\/kru\/?$/);
});

test('signed out: welcome screens, then guest home; a lesson opens the sign-up sheet', async ({ page }) => {
  // First open goes to the welcome screens; "ลองดูก่อน" shows the guest home instead of the login page.
  await page.goto('/kru');
  await expect(page).toHaveURL(/\/kru\/welcome/);
  await expect(page.getByTestId('welcome-next')).toBeVisible();
  // Answer the cookie banner first: on a phone it sits over the welcome buttons.
  await page.getByRole('button', { name: 'ไม่ยอมรับ' }).click();
  await page.getByTestId('welcome-skip').click();
  await page.getByTestId('welcome-guest').click();
  await expect(page.getByTestId('kru-guest-home')).toBeVisible();
  await expect(page.getByTestId('guest-free-exam')).toBeVisible();
  // Seen once: the next open goes straight to the guest home.
  await page.goto('/kru');
  await expect(page.getByTestId('kru-guest-home')).toBeVisible();
  await expect(page).toHaveURL(/\/kru\/?$/);
  // The lesson list is open to look at; opening a lesson asks to sign up.
  await page.goto('/kru/lessons?part=a');
  await page.locator('[data-testid^="lesson-card-"]').first().click();
  await expect(page.getByTestId('lock-sheet')).toBeVisible();
  await page.getByTestId('lock-sheet-later').click();
  await expect(page.getByTestId('lock-sheet')).toBeHidden();
  await page.locator('[data-testid^="lesson-card-"]').first().click();
  await page.getByTestId('lock-sheet-signup').click();
  await expect(page).toHaveURL(/\/register/);
});
