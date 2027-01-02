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
    data: { name: 'e2e', email: `kru-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`, password: 'honey-pass-123' },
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

test('the print settings are on the set page and locked without a paid plan', async ({ page, baseURL }) => {
  await signUp(page, baseURL!);
  await page.goto('/kru/set?id=a-full-1');
  await expect(page.getByTestId('set-print')).toBeVisible();
  await expect(page.getByTestId('set-print-color')).toBeDisabled();
  await expect(page.getByTestId('set-print-bw')).toBeDisabled();
  expect((await page.request.get('/api/kru/sets/a-full-1/print')).status()).toBe(403);
});

test('a lesson reads plain or highlighted, and the choice is kept', async ({ page, baseURL }) => {
  await signUp(page, baseURL!);
  await page.goto('/kru/lesson?id=a-en-grammar');
  const marked = () => page.getByTestId('key-term').evaluateAll((els) => els.filter((e) => getComputedStyle(e).backgroundImage !== 'none').length);
  await expect(page.getByTestId('read-mark')).toBeChecked();
  expect(await marked()).toBeGreaterThan(0);
  await page.getByTestId('read-plain').click();
  await expect(page.getByTestId('read-plain')).toBeChecked();
  expect(await marked()).toBe(0);
  await page.reload();
  await expect(page.getByTestId('read-plain')).toBeChecked();
  expect(await marked()).toBe(0);
});

test('fractions are stacked in a lesson and its quiz, and nothing floats a reading percentage', async ({ page, baseURL }) => {
  await signUp(page, baseURL!);
  await page.goto('/kru/lesson?id=a-an-fraction');
  const lesson = page.getByTestId('kru-lesson');
  const quarter = lesson.getByRole('img', { name: 'เศษ 1 ส่วน 4', exact: true }).first();
  await expect(quarter).toBeVisible();
  // Both numbers in one measurement: the page may still be sliding in.
  const gap = await quarter.evaluate((el) => el.children[1]!.getBoundingClientRect().top - el.children[0]!.getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThanOrEqual(-1);
  await expect(page.getByTestId('lesson-quiz').getByTestId('fraction').first()).toBeVisible();
  expect(await lesson.innerText()).not.toMatch(/\d\/\d+ ของ|x\/\d|อ่านไปแล้ว/);
});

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
  await expect(page.getByTestId('result-score')).toContainText('ได้ 100 จาก 200 คะแนน');
  await expect(page.getByTestId('result-score')).toContainText('ยังไม่ผ่าน');
  // Each subject shows its total; its topics open on a tap on a phone and always show on wider screens. An old result never says that the time ran out.
  const analysis = page.getByTestId('result-subject-a-analysis');
  await expect(analysis).toContainText('0/100');
  const topic = analysis.getByText('0/', { exact: false }).nth(1);
  if (page.viewportSize()!.width < 768) {
    await expect(topic).toHaveCount(0);
    await page.getByTestId('result-fold-a-analysis').click();
  } else {
    await expect(page.getByTestId('result-fold-a-analysis')).toHaveCount(0);
  }
  await expect(topic).toBeVisible();
  await expect(page.getByTestId('time-out')).toHaveCount(0);

  // The answers come 10 at a time, and one next step (a lesson) follows them.
  const cards = page.getByTestId('review-list').locator(':scope > *:not([data-testid="review-more"])');
  await expect(cards).toHaveCount(10);
  await expect(page.getByTestId('review-more')).toHaveCount(0);
  await page.getByTestId('toggle-all').click();
  await expect(cards).toHaveCount(10);
  await expect(page.getByTestId('review-more')).toHaveText('ดูต่ออีก 10 ข้อ (เหลือ 20 ข้อ)');
  await page.getByTestId('review-more').click();
  await expect(cards).toHaveCount(20);
  await page.getByTestId('review-more').click();
  await expect(cards).toHaveCount(30);
  await expect(page.getByTestId('review-more')).toHaveCount(0);
  await expect(page.getByTestId('result-next')).toHaveCount(1);
  await page.getByTestId('result-next-lesson').click();
  await expect(page).toHaveURL(/\/kru\/lesson\/?\?id=a-an-/);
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
  // Leaving the page sends the answer (or the reopened page does immediately on mount from its device copy):
  // wait for the reopened attempt load, and only require the PUT if that open didn't already have the answer.
  const openAfterReload = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `/api/kru/attempts/${open.attemptId}/open` &&
      r.request().method() === 'POST' &&
      r.status() === 200,
  );
  const saved = page
    .waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/kru/attempts/${open.attemptId}/state` &&
        r.request().method() === 'PUT' &&
        r.status() === 200,
    )
    .catch(() => null);
  await page.reload();
  await expect(page.getByTestId(`choice-${q.id}-2`)).toBeVisible();
  const openBody = (await (await openAfterReload).json()) as KruOpenAttemptResponse;
  if (openBody.state?.answers[q.id] !== 2) {
    expect(await saved).not.toBeNull();
  }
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
  const before = await cards.count();
  expect(before).toBeGreaterThan(1);
  // Phones show search + subject chips only (L's pick 3A, no filter button), so the filter popup is checked on wider screens.
  if (testInfo.project.name !== 'phone-360') {
    // Nothing is rated yet: the popup's button says how many it will show before applying.
    // The built-in list shows first and the server's longer list replaces it a moment later, so the
    // cards are checked against the popup's number (they follow it once the list has settled).
    await page.getByTestId('lesson-filter').click();
    await page.getByTestId('filter-status-understood').click();
    await expect(page.getByTestId('lesson-filter-apply')).toHaveText('แสดง 0 บท');
    await page.getByTestId('filter-status-unrated').click();
    await expect(page.getByTestId('lesson-filter-apply')).toHaveText(/^แสดง [1-9]\d* บท$/);
    const total = Number(/\d+/.exec((await page.getByTestId('lesson-filter-apply').textContent()) ?? '')![0]);
    await expect(page.getByTestId('lesson-filter-apply')).toHaveText(`แสดง ${total} บท`);
    await page.getByTestId('filter-status-understood').click();
    await page.getByTestId('lesson-filter-apply').click();
    await expect(page.getByTestId('lessons-empty')).toBeVisible();
    await page.getByTestId('lessons-empty').getByRole('button', { name: 'ล้างตัวกรอง' }).click();
    await expect(page.getByTestId('lessons-empty')).toHaveCount(0);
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

test('Profile picture opens the avatar popup and saves a new pick', async ({ page, baseURL }) => {
  await signUp(page, baseURL!);
  await page.goto('/kru/profile');
  await page.getByTestId('profile-avatar').click();
  await expect(page.getByTestId('avatar-popup')).toBeVisible();
  await page.getByTestId('avatar-reward-star').click();
  await expect(page.getByTestId('avatar-reward-star')).toHaveAttribute('aria-checked', 'true');
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/kru/profile') && r.request().method() === 'PUT');
  await page.getByTestId('avatar-popup-save').click();
  const res = await saved;
  expect(res.status()).toBe(200);
  expect((res.request().postDataJSON() as { avatar?: { id: string } }).avatar?.id).toBe('reward-star');
  await expect(page.getByTestId('avatar-popup')).toHaveCount(0);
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
  const readyState = page.getByTestId('flashcards-empty').or(page.getByTestId('start-box'));
  await expect(readyState).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('Flashcards: one tap on a pack starts a round, and every back button returns to the page it names', async ({ page, baseURL }) => {
  await signUp(page, baseURL!);
  // Made-up cards: the real ones are not in this repository.
  const deck = (lesson: string, subjectId: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `t-${lesson}-${i}`, subjectId, front: `คำถาม ${lesson} ${i}`, back: `ตอบ ${i}`, difficulty: 1, tags: [`lesson:${lesson}`] }));
  const cards = [...deck('a-en-grammar', 'a-english', 12), ...deck('a-gt-law', 'a-teacher', 45)];
  await page.route('**/api/kru/flashcards*', (r) => r.fulfill({ json: { cards } }));

  await page.goto('/kru/part?id=a');
  await page.getByTestId('door-flashcards').click();
  await expect(page.getByTestId('pack-50')).toBeVisible();
  await page.getByTestId('pack-10').click();
  await expect(page.getByTestId('round-count')).toHaveText('1 / 10');
  await page.getByTestId('study-card').click();
  await expect(page.getByTestId('study-card')).toContainText('คำตอบ');
  await page.goBack();
  await expect(page.getByTestId('pack-50')).toBeVisible();

  // Picked lessons only: 12 cards give a pack of 10 and a pack of all 12.
  await page.getByTestId('scope-pick').click();
  await page.getByTestId('scope-a-en-grammar').click();
  await page.getByTestId('scope-apply').click();
  await expect(page.getByTestId('pack-12')).toBeVisible();
  await expect(page.getByTestId('pack-20')).toHaveCount(0);

  // A lesson's summary: read, practise, come back to the same summary.
  await page.getByTestId('deck-a-en-grammar').click();
  await expect(page).toHaveURL(/lesson=a-en-grammar/);
  await page.getByTestId('pack-12').last().click();
  await expect(page.getByTestId('round-count')).toHaveText('1 / 12');
  await page.getByTestId('round-exit').click();
  await expect(page).toHaveURL(/lesson=a-en-grammar/);

  // A round lives in memory: a reload has no cards and goes to the flashcards page.
  await page.goto('/kru/round');
  await expect(page).toHaveURL(/\/kru\/flashcards/);
});

test('Vocabulary: filter the word table, then practise those words', async ({ page, baseURL }) => {
  await signUp(page, baseURL!);
  await page.goto('/kru/vocab');
  await page.getByTestId('vocab-search').fill('policy');
  await expect(page.getByTestId('vocab-list')).toContainText('policy');
  await page.getByTestId('vocab-search').fill('');
  await page.getByTestId('pack-10').click();
  await expect(page.getByTestId('round-count')).toHaveText('1 / 10');
  await page.getByTestId('round-exit').click();
  await expect(page).toHaveURL(/\/kru\/vocab/);
});

test('the site root is the landing page, and a signed-in member goes straight into the app', async ({ page, baseURL }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('section.s-hero h1')).toBeVisible();
  await signUp(page, baseURL!);
  await page.goto('/');
  await expect(page).toHaveURL(/\/kru\/?$/);
});

test('landing plan buttons follow the server: LINE while payment is off, sign-up once it is on; no single-lesson card', async ({ page, request }) => {
  const { enabled } = await (await request.get('/api/billing/status')).json();
  await page.goto('/');
  for (const name of ['เริ่มด้วยรายเดือน', 'เลือกรายปี']) {
    const link = page.getByRole('link', { name });
    if (enabled) await expect(link).toHaveAttribute('href', '/register');
    else await expect(link).toHaveAttribute('href', /line\.me\/R\/(ti\/p|oaMessage)\/@614mmwyf/);
  }
  await expect(page.getByText('ซื้อเฉพาะบทเรียน')).toHaveCount(0);
  await page.goto('/kru/checkout?plan=year');
  await expect(page).toHaveURL(/\/(login|kru\/plans|kru\/checkout)/);
});

test('landing sign-up buttons go to /register, and BeeReady logo returns home properly', async ({ page, baseURL }) => {
  // The approved landing page (static, with its motion): sign-up CTAs open the register page.
  await page.goto('/');
  await page.getByRole('link', { name: /สมัครฟรี \d+ วัน/ }).click();
  await expect(page).toHaveURL(/\/register\/?$/);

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
